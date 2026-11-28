//! ElevenLabs as the voice agent's speaker. Deepgram still listens, thinks
//! and decides when to talk; when ElevenLabs is chosen, VoiceFlow sends each
//! of the agent's lines here and plays the audio instead of Deepgram's.
//! The ElevenLabs key only ever goes to api.elevenlabs.io.

use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};

use crate::{
    errors::AppError,
    security::{self, CredentialKind},
};

const API: &str = "https://api.elevenlabs.io";

/// One ElevenLabs speech model and what it can do.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: &'static str,
    pub label: &'static str,
    /// Understands inline audio tags such as [laughs].
    pub audio_tags: bool,
    /// Served by the Text to Dialogue API rather than Text to Speech.
    #[serde(skip)]
    dialogue: bool,
}

/// Newest and recommended first. See elevenlabs.io/docs/overview/models.
pub const MODELS: [Model; 5] = [
    Model { id: "eleven_v4_turbo", label: "Eleven v4 Turbo (recommended)", audio_tags: true, dialogue: true },
    Model { id: "eleven_v4", label: "Eleven v4 (slower, highest quality)", audio_tags: true, dialogue: true },
    Model { id: "eleven_v3_conversational", label: "Eleven v3 Conversational", audio_tags: true, dialogue: true },
    Model { id: "eleven_v3", label: "Eleven v3 (slower)", audio_tags: true, dialogue: true },
    Model { id: "eleven_flash_v2_5", label: "Eleven Flash v2.5 (fastest, no audio tags)", audio_tags: false, dialogue: false },
];
pub const DEFAULT_MODEL: &str = "eleven_v4_turbo";

/// The model with this id, or the default for an unknown one.
pub fn model(id: &str) -> &'static Model {
    MODELS.iter().find(|model| model.id == id).unwrap_or(&MODELS[0])
}

/// Characters sent for speech since the app started, for the usage estimate.
static CHARACTERS_SENT: AtomicU64 = AtomicU64::new(0);
static REQUESTS_SENT: AtomicU64 = AtomicU64::new(0);

/// ElevenLabs sends snake_case; the UI gets camelCase.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all(serialize = "camelCase", deserialize = "snake_case"))]
pub struct Voice {
    pub voice_id: String,
    pub name: String,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub preview_url: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub tier: String,
    /// Characters (credits) used and allowed this billing period, as ElevenLabs reports them.
    pub used: u64,
    pub limit: u64,
    pub resets_at: Option<i64>,
    /// What VoiceFlow itself sent since it started: an estimate, not billing.
    pub session_characters: u64,
    pub session_requests: u64,
}

fn key() -> Result<String, AppError> {
    security::get(CredentialKind::ElevenLabs).map_err(|_| AppError::Credential("Add your ElevenLabs API key first.".into()))
}

async fn key_async() -> Result<String, AppError> {
    tokio::task::spawn_blocking(key)
        .await
        .map_err(|error| AppError::Credential(error.to_string()))?
}

/// Turns an ElevenLabs error response into something a person can act on.
async fn explain(response: reqwest::Response) -> AppError {
    let status = response.status().as_u16();
    let body: serde_json::Value = response.json().await.unwrap_or_default();
    let code = body["detail"]["status"].as_str().or(body["detail"]["code"].as_str()).unwrap_or_default().to_owned();
    let detail = body["detail"]["message"].as_str().or(body["detail"].as_str()).unwrap_or_default().to_owned();
    AppError::Configuration(describe_error(status, &code, &detail))
}

fn describe_error(status: u16, code: &str, detail: &str) -> String {
    let message = match (status, code) {
        (_, "quota_exceeded") => "ElevenLabs is out of credits for this billing period.",
        (_, "missing_permissions") => "This ElevenLabs key is missing a permission VoiceFlow needs (Text to Speech, Voices read and User read).",
        (401, _) => "ElevenLabs rejected the API key. Check it and save it again.",
        (402, _) => "ElevenLabs needs a paid plan or more credits for this.",
        (404, _) => "ElevenLabs couldn't find that voice. Pick another one.",
        (422, _) => "ElevenLabs can't use this voice with this model. Pick another voice or model.",
        (429, _) => "ElevenLabs is rate limiting requests. Try again in a moment.",
        (500..=599, _) => "ElevenLabs is having trouble right now. Try again shortly.",
        _ => "",
    };
    match (message.is_empty(), detail.is_empty()) {
        (false, _) => message.to_owned(),
        (true, false) => format!("ElevenLabs: {detail}"),
        (true, true) => format!("ElevenLabs returned an error ({status})."),
    }
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(8))
        .build()
        .unwrap_or_default()
}

/// Voices this account can use, by name.
pub async fn voices() -> Result<Vec<Voice>, AppError> {
    let key = key_async().await?;
    #[derive(Deserialize)]
    struct Page {
        voices: Vec<Voice>,
    }
    let response = client()
        .get(format!("{API}/v2/voices"))
        .query(&[("page_size", "100"), ("sort", "name"), ("sort_direction", "asc"), ("include_total_count", "false")])
        .header("xi-api-key", key)
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|error| AppError::Configuration(format!("Couldn't reach ElevenLabs: {error}")))?;
    if !response.status().is_success() {
        return Err(explain(response).await);
    }
    let page: Page = response.json().await.map_err(|error| AppError::Configuration(error.to_string()))?;
    Ok(page.voices)
}

/// Checks the key and returns the account's credit use. Doubles as "Test connection".
pub async fn account() -> Result<Account, AppError> {
    let key = key_async().await?;
    let response = client()
        .get(format!("{API}/v1/user/subscription"))
        .header("xi-api-key", key)
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|error| AppError::Configuration(format!("Couldn't reach ElevenLabs: {error}")))?;
    if !response.status().is_success() {
        return Err(explain(response).await);
    }
    let body: serde_json::Value = response.json().await.map_err(|error| AppError::Configuration(error.to_string()))?;
    Ok(Account {
        tier: body["tier"].as_str().unwrap_or("unknown").to_owned(),
        used: body["character_count"].as_u64().unwrap_or(0),
        limit: body["character_limit"].as_u64().unwrap_or(0),
        resets_at: body["next_character_count_reset_unix"].as_i64(),
        session_characters: CHARACTERS_SENT.load(Ordering::Relaxed),
        session_requests: REQUESTS_SENT.load(Ordering::Relaxed),
    })
}

/// What to say, how, and to whom the audio goes.
pub struct Line {
    pub text: String,
    pub voice_id: String,
    pub model: &'static Model,
}

/// Streams one line as 16-bit mono PCM at `rate` Hz, calling `on_audio` with
/// each piece as it arrives. Stops early when `on_audio` returns false
/// (the user interrupted), which also drops the request.
pub async fn speak(line: &Line, rate: u32, mut on_audio: impl FnMut(Vec<u8>) -> bool) -> Result<(), AppError> {
    let text = if line.model.audio_tags { line.text.trim().to_owned() } else { strip_tags(&line.text) };
    if text.is_empty() {
        return Ok(());
    }
    let key = key_async().await?;
    let format = format!("pcm_{rate}");
    let request = if line.model.dialogue {
        client()
            .post(format!("{API}/v1/text-to-dialogue/stream"))
            .json(&serde_json::json!({ "inputs": [{ "text": text, "voice_id": line.voice_id }], "model_id": line.model.id }))
    } else {
        client()
            .post(format!("{API}/v1/text-to-speech/{}/stream", line.voice_id))
            .json(&serde_json::json!({ "text": text, "model_id": line.model.id }))
    };
    CHARACTERS_SENT.fetch_add(text.chars().count() as u64, Ordering::Relaxed);
    REQUESTS_SENT.fetch_add(1, Ordering::Relaxed);
    let mut response = request
        .query(&[("output_format", format.as_str())])
        .header("xi-api-key", key)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|error| AppError::Configuration(format!("Couldn't reach ElevenLabs: {error}")))?;
    if !response.status().is_success() {
        return Err(explain(response).await);
    }
    // PCM samples are two bytes; a chunk can end halfway through one.
    let mut odd_byte: Option<u8> = None;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| AppError::Configuration(format!("ElevenLabs stopped mid-sentence: {error}")))?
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

/// Removes inline audio tags like "[laughs]" or "[sighs softly]", for the
/// transcript and for models that would read them out loud.
pub fn strip_tags(text: &str) -> String {
    static TAG: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let tag = TAG.get_or_init(|| regex::Regex::new(r"\[[A-Za-z][A-Za-z '\-]{0,40}\]").expect("valid tag pattern"));
    static WRAP: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    // Grok's delivery tags wrap words, like <whisper>secret</whisper>: keep the words.
    let wrap = WRAP.get_or_init(|| regex::Regex::new(r"</?(?:soft|whisper|loud|build-intensity|decrease-intensity|higher-pitch|lower-pitch|slow|fast|sing-song|singing|emphasis)>").expect("valid wrap pattern"));
    let without = tag.replace_all(text, "");
    let without = wrap.replace_all(&without, "");
    without.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// How the agent should write when its voice understands audio tags.
pub fn tag_instructions(intensity: &str) -> String {
    let amount = match intensity {
        "subtle" => "Use a tag rarely, at most one every few replies, and only for clear moments.",
        "expressive" => "Use tags freely where they fit, often one per reply, but never more than two.",
        _ => "Use a tag now and then, at most one per reply, and most replies need none.",
    };
    format!(
        "Your voice can perform inline audio tags written in square brackets, placed right before the words they colour, like \"[laughs] Okay, that one got me.\" or \"[sighs] Fine, let's fix it.\" Useful tags: [laughs], [chuckles], [sighs], [whispers], [excited], [curious], [thoughtful], [nervous], [sarcastic], [warmly], [hesitates], [pause]. Pick them from the moment: laugh at a real joke, sigh at a tedious task, soften for bad news, lift for good news. {amount} Prefer subtle over theatrical: you are a person talking, not a narrator. Never describe actions in any other form, such as *sigh* or (laughs). Tags never change what you mean, and the rest of the reply stays plain spoken text."
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_audio_tags_but_keeps_other_brackets_and_words() {
        assert_eq!(strip_tags("[laughs] Okay, [sighs softly] fine."), "Okay, fine.");
        assert_eq!(strip_tags("Item [1] stays"), "Item [1] stays");
        assert_eq!(strip_tags("[whispers]"), "");
        assert_eq!(strip_tags("[long-pause] Okay. <whisper>It's a secret.</whisper>"), "Okay. It's a secret.");
    }

    #[test]
    fn reads_voices_as_elevenlabs_sends_them() {
        let voice: Voice = serde_json::from_str(r#"{"voice_id":"abc","name":"Aria","category":"premade","preview_url":"https://x/p.mp3"}"#).unwrap();
        assert_eq!(voice.voice_id, "abc");
        let sent = serde_json::to_value(&voice).unwrap();
        assert_eq!(sent["voiceId"], "abc");
        assert_eq!(sent["previewUrl"], "https://x/p.mp3");
    }

    #[test]
    fn knows_which_models_take_audio_tags() {
        assert!(model("eleven_v4_turbo").audio_tags);
        assert!(!model("eleven_flash_v2_5").audio_tags);
        assert_eq!(model("eleven_retired_model").id, DEFAULT_MODEL);
    }

    #[test]
    fn explains_errors_in_plain_words() {
        assert!(describe_error(401, "quota_exceeded", "").contains("out of credits"));
        assert!(describe_error(401, "invalid_api_key", "").contains("rejected the API key"));
        assert_eq!(describe_error(418, "", "teapot"), "ElevenLabs: teapot");
    }

    #[test]
    fn intensity_changes_how_often_tags_are_used() {
        assert_ne!(tag_instructions("subtle"), tag_instructions("expressive"));
        assert!(tag_instructions("balanced").contains("[laughs]"));
    }
}
