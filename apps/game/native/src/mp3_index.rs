//! An exact index for MP3s with a variable bitrate.
//!
//! Such an MP3 only has a table of 100 rough positions, if any. Chromium seeks with that and takes the
//! landing spot for the requested time, so a song that doesn't start at 0 is off by up to seconds.
//! An MP4 lists every frame instead. `mp4_header` makes everything of one that comes before the audio, so
//! that followed by the untouched MP3 file it's a complete MP4: no copy of the audio is needed.

/// Frames that must follow each other before a sync word counts: tags and covers contain fake ones.
const FRAMES_TO_SYNC: usize = 3;
/// What every decoder adds to the encoder's own delay, in samples.
const DECODER_DELAY: u32 = 529;

#[derive(Clone, Copy, PartialEq, Debug)]
struct FrameHeader {
    mpeg1: bool,
    sample_rate: u32,
    mono: bool,
    bitrate: u32,
    size: usize,
}

impl FrameHeader {
    /// Only layer 3. The free format (no bitrate in the header) isn't supported.
    fn parse(bytes: &[u8]) -> Option<Self> {
        let &[a, b, c, d] = bytes.get(..4)? else {
            return None;
        };
        if a != 0xFF || b & 0xE0 != 0xE0 || (b >> 1) & 3 != 1 {
            return None;
        }
        let (mpeg1, divisor) = match (b >> 3) & 3 {
            3 => (true, 1),
            2 => (false, 2),
            0 => (false, 4),
            _ => return None,
        };
        let kbps: [u32; 16] = if mpeg1 {
            [
                0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
            ]
        } else {
            [
                0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
            ]
        };
        let bitrate = kbps[usize::from(c >> 4)] * 1000;
        let sample_rate = [44_100, 48_000, 32_000, 0][usize::from((c >> 2) & 3)] / divisor;
        if bitrate == 0 || sample_rate == 0 {
            return None;
        }
        let padding = u32::from((c >> 1) & 1);
        let size = (if mpeg1 { 144 } else { 72 }) * bitrate / sample_rate + padding;
        Some(Self {
            mpeg1,
            sample_rate,
            mono: d >> 6 == 3,
            bitrate,
            size: size as usize,
        })
    }

    fn samples(self) -> u32 {
        if self.mpeg1 { 1152 } else { 576 }
    }

    fn same_stream(self, other: Self) -> bool {
        (self.mpeg1, self.sample_rate, self.mono) == (other.mpeg1, other.sample_rate, other.mono)
    }
}

/// Frames right behind each other.
#[derive(Debug, PartialEq)]
struct Run {
    offset: usize,
    sizes: Vec<u32>,
}

/// The MP4 header to put in front of the MP3 file `mp3`, or `None` when it doesn't need one (a constant
/// bitrate, which Chromium seeks well enough) or isn't an MP3 this understands.
pub fn mp4_header(mp3: &[u8]) -> Option<Vec<u8>> {
    let (first, mut runs) = find_frames(mp3)?;

    // The frame of the info tag is no audio, players skip it. They also skip the silence the encoder put
    // in front: leaving out the frames it fills keeps the same timeline, to about a millisecond.
    let first_frame = &mp3[runs[0].offset..runs[0].offset + runs[0].sizes[0] as usize];
    if let Some(delay) = info_tag(first_frame, first) {
        let silent = (delay + first.samples() / 2) / first.samples();
        drop_frames(&mut runs, 1 + silent as usize);
    }
    if runs.is_empty() {
        return None;
    }

    header(first, &runs, mp3.len())
}

/// Every frame of the file, or `None` without any or with only one bitrate.
fn find_frames(mp3: &[u8]) -> Option<(FrameHeader, Vec<Run>)> {
    let mut position = sync(mp3, skip_id3(mp3), None)?;
    let first = FrameHeader::parse(&mp3[position..])?;
    let mut runs = vec![Run {
        offset: position,
        sizes: Vec::new(),
    }];
    // The info tag's frame has a bitrate of its own, also in files with a constant one.
    let mut bitrate = None;
    let mut variable = false;
    let mut frames = 0;

    while position < mp3.len() {
        let frame = FrameHeader::parse(&mp3[position..]).filter(|frame| frame.same_stream(first));
        let Some(frame) = frame else {
            // Broken data or the tags at the end: go on where frames follow again.
            let Some(next) = sync(mp3, position + 1, Some(first)) else {
                break;
            };
            position = next;
            runs.push(Run {
                offset: position,
                sizes: Vec::new(),
            });
            continue;
        };
        if position + frame.size > mp3.len() {
            break;
        }
        if frames > 0 {
            variable |= *bitrate.get_or_insert(frame.bitrate) != frame.bitrate;
        }
        frames += 1;
        runs.last_mut()?.sizes.push(frame.size as u32);
        position += frame.size;
    }

    runs.retain(|run| !run.sizes.is_empty());
    (variable && !runs.is_empty()).then_some((first, runs))
}

/// The next position from `from` on where several frames follow each other.
fn sync(mp3: &[u8], from: usize, stream: Option<FrameHeader>) -> Option<usize> {
    (from..mp3.len().saturating_sub(3)).find(|&start| {
        let Some(first) = FrameHeader::parse(&mp3[start..]) else {
            return false;
        };
        if stream.is_some_and(|stream| !first.same_stream(stream)) {
            return false;
        }
        let mut position = start + first.size;
        (1..FRAMES_TO_SYNC).all(|_| {
            let next = mp3.get(position..).and_then(FrameHeader::parse);
            position += next.map_or(0, |next| next.size);
            next.is_some_and(|next| next.same_stream(first))
        })
    })
}

/// Where the ID3v2 tags at the start end.
fn skip_id3(mp3: &[u8]) -> usize {
    let mut position = 0;
    while let Some(tag) = mp3.get(position..position + 10) {
        if !tag.starts_with(b"ID3") {
            break;
        }
        let size = tag[6..10]
            .iter()
            .fold(0, |size, byte| size << 7 | usize::from(byte & 0x7F));
        let footer = if tag[5] & 0x10 != 0 { 10 } else { 0 };
        position += 10 + size + footer;
    }
    position
}

/// Whether `frame` is an info tag instead of audio, and how many samples of silence come first (0 when it
/// doesn't say). Reads the delay for the same encoders as FFmpeg, so Chromium's timeline stays the same.
fn info_tag(frame: &[u8], header: FrameHeader) -> Option<u32> {
    if frame.get(36..40) == Some(b"VBRI") {
        return Some(0);
    }
    let start = 4 + match (header.mpeg1, header.mono) {
        (true, false) => 32,
        (true, true) | (false, false) => 17,
        (false, true) => 9,
    };
    let tag = frame.get(start..)?;
    if !tag.starts_with(b"Xing") && !tag.starts_with(b"Info") {
        return None;
    }
    let flags = *tag.get(7)?;
    let fields = [(1, 4), (2, 4), (4, 100), (8, 4)];
    let encoder = 8 + fields
        .iter()
        .filter(|(flag, _)| flags & flag != 0)
        .map(|(_, size)| size)
        .sum::<usize>();
    let Some(encoder) = tag.get(encoder..encoder + 24) else {
        return Some(0);
    };
    let known = [b"LAME", b"Lavf", b"Lavc"]
        .iter()
        .any(|name| encoder.starts_with(*name));
    if !known {
        return Some(0);
    }
    Some((u32::from(encoder[21]) << 4 | u32::from(encoder[22]) >> 4) + DECODER_DELAY)
}

fn drop_frames(runs: &mut Vec<Run>, mut count: usize) {
    while let Some(run) = runs.first_mut() {
        let dropped = count.min(run.sizes.len());
        run.offset += run
            .sizes
            .drain(..dropped)
            .map(|size| size as usize)
            .sum::<usize>();
        count -= dropped;
        if !run.sizes.is_empty() {
            break;
        }
        runs.remove(0);
    }
}

/// `None` for files too big for 32-bit offsets.
fn header(stream: FrameHeader, runs: &[Run], mp3_size: usize) -> Option<Vec<u8>> {
    // The offsets count from the start of the MP4, but their values don't change the header's size.
    let size = movie(stream, runs, 0)?.len();
    let mut bytes = movie(stream, runs, size)?;
    u32::try_from(size + mp3_size).ok()?;
    let mdat_size = u32::try_from(8 + mp3_size).ok()?;
    let mdat = bytes.len() - 8;
    bytes[mdat..mdat + 4].copy_from_slice(&mdat_size.to_be_bytes());
    Some(bytes)
}

/// Everything up to where the MP3 file goes, which starts at `mp3_offset`.
fn movie(stream: FrameHeader, runs: &[Run], mp3_offset: usize) -> Option<Vec<u8>> {
    const MATRIX: [u32; 9] = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x4000_0000];
    const LANGUAGE_UNDEFINED: u32 = 0x55C4_0000;

    let sizes: Vec<u32> = runs
        .iter()
        .flat_map(|run| run.sizes.iter().copied())
        .collect();
    let frames = u32::try_from(sizes.len()).ok()?;
    let duration = frames.checked_mul(stream.samples())?;
    let rate = stream.sample_rate;
    let channels = if stream.mono { 1 } else { 2 };

    let mvhd = full_box(
        b"mvhd",
        0,
        &[
            words(&[0, 0, rate, duration, 0x10000, 0x0100_0000, 0, 0]),
            words(&MATRIX),
            words(&[0, 0, 0, 0, 0, 0, 2]),
        ],
    );
    // Flags: enabled and part of the movie.
    let tkhd = full_box(
        b"tkhd",
        3,
        &[
            words(&[0, 0, 1, 0, duration, 0, 0, 0, 0x0100_0000]),
            words(&MATRIX),
            words(&[0, 0]),
        ],
    );
    let mdhd = full_box(
        b"mdhd",
        0,
        &[words(&[0, 0, rate, duration, LANGUAGE_UNDEFINED])],
    );
    let hdlr = full_box(
        b"hdlr",
        0,
        &[words(&[0]), b"soun".to_vec(), words(&[0, 0, 0]), vec![0]],
    );
    let smhd = full_box(b"smhd", 0, &[words(&[0])]);
    // Flags: the media is in this file.
    let dref = full_box(b"dref", 0, &[words(&[1]), full_box(b"url ", 1, &[])]);

    // MPEG-4's numbers for MP3 audio (MPEG-1 and MPEG-2).
    let object_type = if stream.mpeg1 { 0x6B } else { 0x69 };
    let mut decoder = vec![object_type, 0x15, 0, 0, 0];
    decoder.extend(words(&[0, 0]));
    let elementary_stream = [vec![0, 1, 0], descriptor(4, &decoder), descriptor(6, &[2])].concat();
    let esds = full_box(b"esds", 0, &[descriptor(3, &elementary_stream)]);
    let mp4a = mp4_box(
        b"mp4a",
        &[
            words(&[0, 1, 0, 0, channels << 16 | 16, 0, rate << 16]),
            esds,
        ],
    );
    let stsd = full_box(b"stsd", 0, &[words(&[1]), mp4a]);

    let stts = full_box(b"stts", 0, &[words(&[1, frames, stream.samples()])]);
    let mut chunks = Vec::with_capacity(runs.len() * 3);
    let mut offsets = Vec::with_capacity(runs.len());
    for (number, run) in (1..).zip(runs) {
        chunks.extend([number, u32::try_from(run.sizes.len()).ok()?, 1]);
        offsets.push(u32::try_from(mp3_offset + run.offset).ok()?);
    }
    let run_count = u32::try_from(runs.len()).ok()?;
    let stsc = full_box(b"stsc", 0, &[words(&[run_count]), words(&chunks)]);
    let stsz = full_box(b"stsz", 0, &[words(&[0, frames]), words(&sizes)]);
    let stco = full_box(b"stco", 0, &[words(&[run_count]), words(&offsets)]);

    let stbl = mp4_box(b"stbl", &[stsd, stts, stsc, stsz, stco]);
    let minf = mp4_box(b"minf", &[smhd, mp4_box(b"dinf", &[dref]), stbl]);
    let mdia = mp4_box(b"mdia", &[mdhd, hdlr, minf]);
    let moov = mp4_box(b"moov", &[mvhd, mp4_box(b"trak", &[tkhd, mdia])]);
    let ftyp = mp4_box(
        b"ftyp",
        &[b"isom".to_vec(), words(&[0x200]), b"isommp41".to_vec()],
    );
    Some([ftyp, moov, mp4_box(b"mdat", &[])].concat())
}

fn words(values: &[u32]) -> Vec<u8> {
    values
        .iter()
        .flat_map(|value| value.to_be_bytes())
        .collect()
}

fn mp4_box(name: &[u8; 4], parts: &[Vec<u8>]) -> Vec<u8> {
    let content = parts.concat();
    [&words(&[content.len() as u32 + 8]), &name[..], &content].concat()
}

/// A box with a version (always 0) and flags.
fn full_box(name: &[u8; 4], flags: u32, parts: &[Vec<u8>]) -> Vec<u8> {
    mp4_box(name, &[words(&[flags]), parts.concat()])
}

/// Only for content below 128 bytes.
fn descriptor(tag: u8, content: &[u8]) -> Vec<u8> {
    [&[tag, content.len() as u8], content].concat()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An MPEG-1 stereo frame at 48 kHz. `bitrate` is the header's index: 9 is 128 kbps, 11 is 192.
    fn frame(bitrate: u8) -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xFB, bitrate << 4 | 0b0100, 0];
        bytes.resize(FrameHeader::parse(&bytes).unwrap().size, 0);
        bytes
    }

    fn info_frame(encoder: &[u8], delay: u32) -> Vec<u8> {
        let mut bytes = frame(9);
        bytes[36..40].copy_from_slice(b"Xing");
        bytes[43] = 0b1111;
        let start = 36 + 8 + 4 + 4 + 100 + 4;
        bytes[start..start + encoder.len()].copy_from_slice(encoder);
        bytes[start + 21] = (delay >> 4) as u8;
        bytes[start + 22] = (delay << 4) as u8;
        bytes
    }

    fn vbr() -> Vec<u8> {
        [9, 11, 9, 11, 9].map(frame).concat()
    }

    fn find_box<'a>(mp4: &'a [u8], name: &[u8; 4]) -> &'a [u8] {
        let at = mp4.windows(4).position(|bytes| bytes == name).unwrap();
        let size = u32::from_be_bytes(mp4[at - 4..at].try_into().unwrap()) as usize;
        &mp4[at + 4..at - 4 + size.min(mp4.len() - at + 4)]
    }

    fn numbers(bytes: &[u8]) -> Vec<u32> {
        bytes
            .as_chunks()
            .0
            .iter()
            .map(|word| u32::from_be_bytes(*word))
            .collect()
    }

    /// Where the MP4 says each frame is, as positions in the MP3.
    fn indexed_frames(mp3: &[u8]) -> Vec<(usize, usize)> {
        let header = mp4_header(mp3).unwrap();
        let sizes = &numbers(find_box(&header, b"stsz"))[3..];
        let chunks = &numbers(find_box(&header, b"stsc"))[2..];
        let offsets = &numbers(find_box(&header, b"stco"))[2..];
        let mut sizes = sizes.iter();
        let mut frames = Vec::new();
        for (chunk, offset) in chunks.chunks(3).zip(offsets) {
            let mut position = *offset as usize - header.len();
            for size in sizes.by_ref().take(chunk[1] as usize) {
                frames.push((position, *size as usize));
                position += *size as usize;
            }
        }
        assert_eq!(sizes.next(), None);
        frames
    }

    #[test]
    fn indexes_every_frame() {
        assert_eq!(
            indexed_frames(&vbr()),
            [(0, 384), (384, 576), (960, 384), (1344, 576), (1920, 384)]
        );
    }

    #[test]
    fn covers_the_whole_file_with_the_last_box() {
        let mp3 = vbr();
        let header = mp4_header(&mp3).unwrap();
        let mdat = &header[header.len() - 8..];

        assert_eq!(&mdat[4..], b"mdat");
        assert_eq!(numbers(&mdat[..4]), [mp3.len() as u32 + 8]);
    }

    #[test]
    fn leaves_a_constant_bitrate_alone() {
        let cbr = [info_frame(b"LAME", 576), frame(11).repeat(5)].concat();

        assert_eq!(mp4_header(&cbr), None);
    }

    #[test]
    fn leaves_out_the_info_tag_and_the_encoders_silence() {
        let mp3 = [info_frame(b"LAME3.100", 576), vbr()].concat();
        assert_eq!(indexed_frames(&mp3)[0], (384 + 384, 576));

        let unknown_encoder = [info_frame(b"Other", 576), vbr()].concat();
        assert_eq!(indexed_frames(&unknown_encoder)[0], (384, 384));
    }

    #[test]
    fn skips_tags_around_the_audio() {
        // A cover with something in it that looks like a frame.
        let mut id3 = b"ID3\x04\0\0\0\0\x01\0".to_vec();
        id3.extend(frame(9).into_iter().take(128));
        let mut mp3 = [id3.clone(), vbr()].concat();
        mp3.extend(b"TAG");
        mp3.extend([0; 125]);

        let frames = indexed_frames(&mp3);
        assert_eq!(frames.len(), 5);
        assert_eq!(frames[0].0, id3.len());
    }

    #[test]
    fn goes_on_after_broken_data() {
        let mp3 = [vbr(), vec![0x42; 100], vbr()].concat();

        let frames = indexed_frames(&mp3);
        assert_eq!(frames.len(), 10);
        assert_eq!(frames[5].0, vbr().len() + 100);
    }

    #[test]
    fn leaves_out_a_cut_off_frame() {
        let mut mp3 = vbr();
        mp3.truncate(mp3.len() - 1);

        assert_eq!(indexed_frames(&mp3).len(), 4);
    }

    #[test]
    fn refuses_what_isnt_an_mp3() {
        assert_eq!(mp4_header(&[]), None);
        assert_eq!(mp4_header(b"ID3"), None);
        assert_eq!(mp4_header(b"ID3\x04\0\0\x7F\x7F\x7F\x7F"), None);
        assert_eq!(mp4_header(&[0xFF; 5000]), None);
        assert_eq!(mp4_header(&[0; 5000]), None);
    }

    proptest::proptest! {
        #[test]
        fn never_panics(start in 0usize..2000, junk in proptest::collection::vec(proptest::num::u8::ANY, 0..300)) {
            let mut mp3 = [info_frame(b"LAME", 576), vbr()].concat();
            let start = start.min(mp3.len());
            let end = (start + junk.len()).min(mp3.len());
            mp3.splice(start..end, junk);
            let _ = mp4_header(&mp3);
        }
    }
}
