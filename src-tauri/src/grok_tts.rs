//! Grok (xAI) as the voice agent's speaker, reached through OpenRouter's
//! OpenAI-compatible speech endpoint. Deepgram still listens and thinks; each
//! of the agent's lines is sent here and the audio streams back as raw PCM.
//! The OpenRouter key only ever goes to openrouter.ai.

use crate::{
    errors::AppError,
    security::{self, CredentialKind},
};

const ENDPOINT: &str = "https://openrouter.ai/api/v1/audio/speech";
const MODEL: &str = "x-ai/grok-voice-tts-1.0";
/// ponytail: OpenRouter doesn't document Grok's PCM rate; xAI's default is
/// 24 kHz, which is also the agent's output rate. If voices ever sound
/// sped up or slowed down, this is the knob.
pub const PCM_RATE: u32 = 24_000;

/// Grok's built-in voices: (id, label).
pub const VOICES: [(&str, &str); 5] = [
    ("eve", "Eve"),
    ("ara", "Ara"),
    ("rex", "Rex"),
    ("sal", "Sal"),
    ("leo", "Leo"),
];
pub const DEFAULT_VOICE: &str = "eve";

pub fn is_voice(id: &str) -> bool {
    VOICES.iter().any(|(voice, _)| *voice == id)
}

async fn key() -> Result<String, AppError> {
    tokio::task::spawn_blocking(|| security::get(CredentialKind::OpenRouter))
        .await
        .map_err(|error| AppError::Credential(error.to_string()))?
        .map_err(|_| AppError::Credential("Add your OpenRouter API key first.".into()))
}

fn describe_error(status: u16, detail: &str) -> String {
    let message = match status {
        401 => "OpenRouter rejected the API key. Check it and save it again.",
        402 => "OpenRouter is out of credits. Add some at openrouter.ai.",
        404 => "OpenRouter couldn't find the Grok voice model.",
        429 => "OpenRouter is rate limiting requests. Try again in a moment.",
        500..=599 => "Grok's voice is having trouble right now. Try again shortly.",
        _ => "",
    };
    match (message.is_empty(), detail.is_empty()) {
        (false, _) => message.to_owned(),
        (true, false) => format!("OpenRouter: {detail}"),
        (true, true) => format!("OpenRouter returned an error ({status})."),
    }
}

/// Streams one line as 16-bit mono PCM at `PCM_RATE`, calling `on_audio` with
/// each piece as it arrives. Stops early when `on_audio` returns false.
pub async fn speak(text: &str, voice: &str, speed: f32, mut on_audio: impl FnMut(Vec<u8>) -> bool) -> Result<(), AppError> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(());
    }
    let key = key().await?;
    let mut response = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(8))
        .build()
        .unwrap_or_default()
        .post(ENDPOINT)
        .bearer_auth(key)
        .json(&serde_json::json!({
            "model": MODEL,
            "input": text,
            "voice": voice,
            "response_format": "pcm",
            "speed": speed.clamp(0.7, 1.5),
        }))
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|error| AppError::Configuration(format!("Couldn't reach OpenRouter: {error}")))?;
    if !response.status().is_success() {
        let status = response.status().as_u16();
        let body: serde_json::Value = response.json().await.unwrap_or_default();
        return Err(AppError::Configuration(describe_error(status, body["error"]["message"].as_str().unwrap_or_default())));
    }
    // PCM samples are two bytes; a chunk can end halfway through one.
    let mut odd_byte: Option<u8> = None;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| AppError::Configuration(format!("Grok stopped mid-sentence: {error}")))?
    {
        let mut bytes = Vec::with_capacity(chunk.len() + 1);
        bytes.extend(odd_byte.take());
        bytes.extend_from_slice(&chunk);
        if bytes.len() % 2 == 1 {
            odd_byte = bytes.pop();
        }
        if !bytes.is_empty() && !on_audio(bytes) {
            return Ok(());
        }
    }
    Ok(())
}

/// How the agent should write for Grok, which performs its own tag set.
pub fn tag_instructions(intensity: &str) -> String {
    let amount = match intensity {
        "subtle" => "Use a tag rarely, at most one every few replies, and only for clear moments.",
        "expressive" => "Use tags freely where they fit, often one per reply, but never more than two.",
        _ => "Use a tag now and then, at most one per reply, and most replies need none.",
    };
    format!(
        "Your voice can perform speech tags. Sounds go in square brackets right where they happen: [laugh], [chuckle], [giggle], [sigh], [breath], [exhale], [tsk], [pause], [long-pause], like \"[chuckle] Okay, that one got me.\" or \"[sigh] Fine, let's fix it.\" Delivery wraps the words it colours: <whisper>…</whisper>, <soft>…</soft>, <emphasis>…</emphasis>, <slow>…</slow>, <fast>…</fast>, <higher-pitch>…</higher-pitch>, <lower-pitch>…</lower-pitch>, like \"<whisper>It's a secret.</whisper>\". Use only these tags. Pick them from the moment: laugh at a real joke, sigh at a tedious task, soften for bad news. {amount} Prefer subtle over theatrical: you are a person talking, not a narrator. Never describe actions in any other form, such as *sigh* or (laughs). Tags never change what you mean."
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_its_voices() {
        assert!(is_voice("eve") && is_voice("leo"));
        assert!(!is_voice("aria"));
    }

    #[test]
    fn explains_errors_in_plain_words() {
        assert!(describe_error(402, "").contains("out of credits"));
        assert_eq!(describe_error(418, "teapot"), "OpenRouter: teapot");
    }

    #[test]
    fn teaches_grok_tags_not_elevenlabs_ones() {
        let rules = tag_instructions("balanced");
        assert!(rules.contains("[laugh]") && rules.contains("<whisper>"));
        assert!(!rules.contains("[laughs]"));
    }
}
