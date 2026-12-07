use lewton::inside_ogg::OggStreamReader;
use std::io::{Read, Seek};

pub fn vorbis_to_wav(input: impl Read + Seek, max_seconds: u32) -> Result<Vec<u8>, String> {
    let mut decoder = OggStreamReader::new(input).map_err(|error| error.to_string())?;
    let channels = u16::from(decoder.ident_hdr.audio_channels);
    let rate = decoder.ident_hdr.audio_sample_rate;
    if !(1..=2).contains(&channels) || !(8_000..=192_000).contains(&rate) {
        return Err("Unsupported Ogg Vorbis audio format.".into());
    }
    let bytes_per_frame = channels * 2;
    let bytes_per_second = rate * u32::from(bytes_per_frame);
    let mut pcm = Vec::new();
    let limit = (u64::from(bytes_per_second) * u64::from(max_seconds)) as usize;
    while let Some(packet) = decoder
        .read_dec_packet_itl()
        .map_err(|error| error.to_string())?
    {
        if channels != u16::from(decoder.ident_hdr.audio_channels)
            || rate != decoder.ident_hdr.audio_sample_rate
        {
            return Err("Ogg Vorbis streams with changing audio formats are unsupported.".into());
        }
        if pcm.len() + packet.len() * 2 > limit {
            return Err("Sound exceeds the preview duration limit.".into());
        }
        for sample in packet {
            pcm.extend_from_slice(&sample.to_le_bytes());
        }
    }
    if pcm.is_empty() {
        return Err("The sound contains no audio.".into());
    }
    let length = u32::try_from(pcm.len()).map_err(|error| error.to_string())?;
    let mut wav = Vec::with_capacity(44 + pcm.len());
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(length + 36).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0"); // 16-byte format chunk, PCM.
    wav.extend_from_slice(&channels.to_le_bytes());
    wav.extend_from_slice(&rate.to_le_bytes());
    wav.extend_from_slice(&bytes_per_second.to_le_bytes());
    wav.extend_from_slice(&bytes_per_frame.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&length.to_le_bytes());
    wav.extend_from_slice(&pcm);
    Ok(wav)
}
