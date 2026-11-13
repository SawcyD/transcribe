//! The local API the Flow Lab VS Code extension talks to. Narrow on purpose:
//! - 127.0.0.1 only, on a port chosen at launch, with a bearer token that is
//!   new every launch; both are in `labs/bridge.json` in the app's data folder.
//! - Requests with an `Origin` header (web pages) or a `Host` other than
//!   127.0.0.1/localhost:<port> (DNS rebinding) are refused.
//! - Every request names a lab folder, which must be a saved built-in lab's
//!   folder. The API reads lab state and runs Check / Hint / Submit; it never
//!   reads, writes or opens files.

use std::{collections::HashMap, future::Future, path::Path, pin::Pin, sync::Arc, time::Duration};

use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::flowlab::{Action, LabView};

/// Requests are tiny; anything bigger is refused.
const MAX_REQUEST: usize = 16 * 1024;

pub type Acted = Pin<Box<dyn Future<Output = Result<LabView, String>> + Send>>;

/// What the API needs from Flow; the app implements it, tests fake it.
pub trait Backend: Send + Sync + 'static {
    /// The lab id for a folder, if it's a saved built-in lab's folder.
    fn lab_for(&self, folder: &Path) -> Option<String>;
    fn view(&self, id: &str) -> Option<LabView>;
    fn act(&self, id: String, action: Action) -> Acted;
    fn changes(&self) -> tokio::sync::broadcast::Receiver<String>;
}

struct Request {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => out.push(b' '),
            b'%' if index + 2 < bytes.len() => {
                match u8::from_str_radix(std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or("zz"), 16) {
                    Ok(byte) => {
                        out.push(byte);
                        index += 2;
                    }
                    Err(_) => out.push(b'%'),
                }
            }
            byte => out.push(byte),
        }
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Reads one request (headers and a Content-Length body), at most 16 KB.
async fn read_request(stream: &mut tokio::net::TcpStream) -> Result<Request, u16> {
    let mut buffer = Vec::with_capacity(1024);
    let mut chunk = [0u8; 2048];
    let header_end = loop {
        if let Some(end) = buffer.windows(4).position(|window| window == b"\r\n\r\n") {
            break end + 4;
        }
        if buffer.len() > MAX_REQUEST {
            return Err(413);
        }
        let read = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut chunk)).await.map_err(|_| 408u16)?.map_err(|_| 400u16)?;
        if read == 0 {
            return Err(400);
        }
        buffer.extend_from_slice(&chunk[..read]);
    };
    let head = String::from_utf8_lossy(&buffer[..header_end]).into_owned();
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or_default().split(' ');
    let (method, target) = (first.next().unwrap_or_default().to_owned(), first.next().unwrap_or_default().to_owned());
    let headers: HashMap<String, String> = lines.filter_map(|line| line.split_once(':')).map(|(key, value)| (key.trim().to_ascii_lowercase(), value.trim().to_owned())).collect();
    let length: usize = headers.get("content-length").and_then(|value| value.parse().ok()).unwrap_or(0);
    if header_end + length > MAX_REQUEST {
        return Err(413);
    }
    let mut body = buffer[header_end..].to_vec();
    while body.len() < length {
        let read = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut chunk)).await.map_err(|_| 408u16)?.map_err(|_| 400u16)?;
        if read == 0 {
            return Err(400);
        }
        body.extend_from_slice(&chunk[..read]);
    }
    body.truncate(length);
    let (path, query) = target.split_once('?').unwrap_or((target.as_str(), ""));
    let query = query.split('&').filter_map(|pair| pair.split_once('=')).map(|(key, value)| (percent_decode(key), percent_decode(value))).collect();
    Ok(Request { method, path: path.to_owned(), query, headers, body })
}

async fn reply(stream: &mut tokio::net::TcpStream, status: u16, body: &serde_json::Value) {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        408 => "Request Timeout",
        413 => "Payload Too Large",
        _ => "Error",
    };
    let text = body.to_string();
    let response = format!("HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
}

fn error(message: &str) -> serde_json::Value {
    serde_json::json!({ "error": message })
}

/// Compares without stopping at the first difference.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

async fn handle(mut stream: tokio::net::TcpStream, token: Arc<String>, port: u16, backend: Arc<dyn Backend>) {
    // One deadline for the whole request, so a trickling client can't hold a task.
    let request = match tokio::time::timeout(Duration::from_secs(10), read_request(&mut stream)).await {
        Ok(Ok(request)) => request,
        Ok(Err(status)) => return reply(&mut stream, status, &error("bad request")).await,
        Err(_) => return reply(&mut stream, 408, &error("too slow")).await,
    };
    // Browsers always send Origin on cross-site requests; the extension never does.
    if request.headers.contains_key("origin") {
        return reply(&mut stream, 403, &error("not for web pages")).await;
    }
    let host = request.headers.get("host").map(String::as_str).unwrap_or_default();
    if host != format!("127.0.0.1:{port}") && host != format!("localhost:{port}") {
        return reply(&mut stream, 403, &error("wrong host")).await;
    }
    let presented = request.headers.get("authorization").and_then(|value| value.strip_prefix("Bearer ")).unwrap_or_default();
    if !same(presented, &token) {
        return reply(&mut stream, 401, &error("missing or wrong token")).await;
    }
    let folder = if request.method == "GET" {
        request.query.get("folder").cloned()
    } else {
        serde_json::from_slice::<serde_json::Value>(&request.body).ok().and_then(|body| body["folder"].as_str().map(str::to_owned))
    };
    let Some(id) = folder.as_deref().and_then(|folder| backend.lab_for(Path::new(folder))) else {
        return reply(&mut stream, 404, &error("that folder isn't a Flow lab")).await;
    };
    let action = match (request.method.as_str(), request.path.as_str()) {
        ("GET", "/v1/lab") => None,
        ("GET", "/v1/events") => return events(stream, id, backend).await,
        ("POST", "/v1/check") => Some(Action::Check),
        ("POST", "/v1/hint") => Some(Action::Hint),
        ("POST", "/v1/submit") => Some(Action::Submit),
        (_, "/v1/lab" | "/v1/events" | "/v1/check" | "/v1/hint" | "/v1/submit") => return reply(&mut stream, 405, &error("wrong method")).await,
        _ => return reply(&mut stream, 404, &error("no such endpoint")).await,
    };
    let result = match action {
        None => backend.view(&id).ok_or_else(|| "that lab isn't open in Flow any more".to_owned()),
        Some(action) => backend.act(id, action).await,
    };
    match result {
        Ok(view) => reply(&mut stream, 200, &serde_json::json!({ "lab": view })).await,
        Err(problem) => reply(&mut stream, 200, &serde_json::json!({ "error": problem })).await,
    }
}

/// Server-Sent Events: the lab now, then again whenever it changes.
async fn events(mut stream: tokio::net::TcpStream, id: String, backend: Arc<dyn Backend>) {
    let mut changes = backend.changes();
    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n";
    if stream.write_all(head.as_bytes()).await.is_err() {
        return;
    }
    let send = |view: Option<LabView>| view.map(|view| format!("event: lab\ndata: {}\n\n", serde_json::to_string(&view).unwrap_or_default()));
    if let Some(event) = send(backend.view(&id)) {
        if stream.write_all(event.as_bytes()).await.is_err() {
            return;
        }
    }
    loop {
        let message = match tokio::time::timeout(Duration::from_secs(20), changes.recv()).await {
            Err(_) => Some(": ping\n\n".to_owned()),
            Ok(Ok(changed)) if changed == id => send(backend.view(&id)),
            Ok(Ok(_)) => None,
            Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(_))) => send(backend.view(&id)),
            Ok(Err(tokio::sync::broadcast::error::RecvError::Closed)) => return,
        };
        if let Some(message) = message {
            if stream.write_all(message.as_bytes()).await.is_err() {
                return;
            }
        }
    }
}

/// Serves until the listener closes.
pub async fn serve(listener: tokio::net::TcpListener, token: String, backend: Arc<dyn Backend>) {
    let port = listener.local_addr().map(|address| address.port()).unwrap_or_default();
    let token = Arc::new(token);
    while let Ok((stream, _)) = listener.accept().await {
        tokio::spawn(handle(stream, Arc::clone(&token), port, Arc::clone(&backend)));
    }
}

/// A fresh token: 64 hex characters from two random v4 UUIDs (244 random bits).
pub fn new_token() -> String {
    format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple())
}

/// Writes the token file readable by this user only (on Windows the app data
/// folder already is per-user).
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(path)?;
        file.write_all(text.as_bytes())
    }
    #[cfg(not(unix))]
    {
        std::fs::write(path, text)
    }
}

/// Flow as the API's backend.
struct App(tauri::AppHandle);

impl Backend for App {
    fn lab_for(&self, folder: &Path) -> Option<String> {
        crate::learning::read(&self.0).ok().and_then(|learning| crate::flowlab::lab_for_folder(&learning, folder)).map(|lab| lab.id)
    }

    fn view(&self, id: &str) -> Option<LabView> {
        crate::learning::read(&self.0).ok().and_then(|learning| crate::flowlab::find_lab(&learning, id)).map(|lab| crate::flowlab::view(&lab))
    }

    fn act(&self, id: String, action: Action) -> Acted {
        let app = self.0.clone();
        Box::pin(async move { crate::flowlab::act(&app, &id, action).await })
    }

    fn changes(&self) -> tokio::sync::broadcast::Receiver<String> {
        crate::flowlab::changes().subscribe()
    }
}

/// Starts the API and writes `labs/bridge.json` for the extension.
pub fn start(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let started = async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|error| error.to_string())?;
            let port = listener.local_addr().map_err(|error| error.to_string())?.port();
            let token = new_token();
            let labs = crate::labs::data_dir(&app)?;
            std::fs::create_dir_all(&labs).map_err(|error| error.to_string())?;
            write_private(&labs.join("bridge.json"), &serde_json::json!({ "port": port, "token": token }).to_string()).map_err(|error| error.to_string())?;
            Ok::<_, String>((listener, token))
        };
        match started.await {
            Ok((listener, token)) => serve(listener, token, Arc::new(App(app))).await,
            Err(problem) => log::warn!("the Flow Lab bridge didn't start: {problem}"),
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake {
        folder: std::path::PathBuf,
        changes: tokio::sync::broadcast::Sender<String>,
    }

    fn lab() -> LabView {
        crate::flowlab::view(&crate::labs::Lab { id: "lab1".into(), builtin: crate::flowlab::BUILTIN.into(), folder: "C:/x".into(), ..Default::default() })
    }

    impl Backend for Fake {
        fn lab_for(&self, folder: &Path) -> Option<String> {
            (folder.canonicalize().ok()? == self.folder.canonicalize().ok()?).then(|| "lab1".to_owned())
        }
        fn view(&self, id: &str) -> Option<LabView> {
            (id == "lab1").then(lab)
        }
        fn act(&self, _id: String, action: Action) -> Acted {
            let changes = self.changes.clone();
            Box::pin(async move {
                let mut view = lab();
                view.feedback = format!("{action:?} done");
                let _ = changes.send("lab1".into());
                Ok(view)
            })
        }
        fn changes(&self) -> tokio::sync::broadcast::Receiver<String> {
            self.changes.subscribe()
        }
    }

    async fn server() -> (u16, String, std::path::PathBuf, Arc<Fake>) {
        let folder = std::env::temp_dir().join(format!("voiceflow-bridge-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let fake = Arc::new(Fake { folder: folder.clone(), changes: tokio::sync::broadcast::channel(8).0 });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let token = new_token();
        tokio::spawn(serve(listener, token.clone(), fake.clone()));
        (port, token, folder, fake)
    }

    async fn send(port: u16, raw: String) -> String {
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        stream.write_all(raw.as_bytes()).await.unwrap();
        let mut response = String::new();
        let _ = tokio::time::timeout(Duration::from_secs(5), stream.read_to_string(&mut response)).await;
        response
    }

    fn encode(text: &str) -> String {
        text.bytes().map(|byte| if byte.is_ascii_alphanumeric() { (byte as char).to_string() } else { format!("%{byte:02X}") }).collect()
    }

    fn get(port: u16, path: &str, token: &str, extra: &str) -> String {
        format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\n{extra}\r\n")
    }

    #[tokio::test]
    async fn refuses_without_the_token_from_web_pages_and_from_other_hosts() {
        let (port, token, folder, _) = server().await;
        let path = format!("/v1/lab?folder={}", encode(&folder.display().to_string()));
        assert!(send(port, get(port, &path, &token, "")).await.starts_with("HTTP/1.1 200"));
        assert!(send(port, get(port, &path, "wrong", "")).await.starts_with("HTTP/1.1 401"));
        assert!(send(port, format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")).await.starts_with("HTTP/1.1 401"));
        assert!(send(port, get(port, &path, &token, "Origin: https://evil.example\r\n")).await.starts_with("HTTP/1.1 403"));
        let rebound = format!("GET {path} HTTP/1.1\r\nHost: evil.example:{port}\r\nAuthorization: Bearer {token}\r\n\r\n");
        assert!(send(port, rebound).await.starts_with("HTTP/1.1 403"));
    }

    #[tokio::test]
    async fn only_saved_lab_folders_and_known_endpoints_work() {
        let (port, token, folder, _) = server().await;
        let other = std::env::temp_dir();
        assert!(send(port, get(port, &format!("/v1/lab?folder={}", encode(&other.display().to_string())), &token, "")).await.starts_with("HTTP/1.1 404"));
        assert!(send(port, get(port, "/v1/lab", &token, "")).await.starts_with("HTTP/1.1 404"), "no folder, no lab");
        let path = |endpoint: &str| format!("{endpoint}?folder={}", encode(&folder.display().to_string()));
        assert!(send(port, get(port, &path("/v1/files"), &token, "")).await.starts_with("HTTP/1.1 404"));
        assert!(send(port, get(port, &path("/v1/check"), &token, "")).await.starts_with("HTTP/1.1 405"), "actions are POST only");
        let big = "x".repeat(MAX_REQUEST + 10);
        let oversized = format!("POST /v1/check HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Length: {}\r\n\r\n{big}", big.len());
        assert!(send(port, oversized).await.starts_with("HTTP/1.1 413"));
    }

    #[tokio::test]
    async fn actions_run_and_events_follow_changes() {
        let (port, token, folder, _) = server().await;
        let body = serde_json::json!({ "folder": folder.display().to_string() }).to_string();
        let check = format!("POST /v1/check HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Length: {}\r\n\r\n{body}", body.len());
        let response = send(port, check.clone()).await;
        assert!(response.starts_with("HTTP/1.1 200") && response.contains("Check done"), "{response}");
        // An events stream gets the lab at once, then again after a change.
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        stream.write_all(get(port, &format!("/v1/events?folder={}", encode(&folder.display().to_string())), &token, "").as_bytes()).await.unwrap();
        let mut seen = String::new();
        let mut chunk = [0u8; 4096];
        let first = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut chunk)).await.unwrap().unwrap();
        seen.push_str(&String::from_utf8_lossy(&chunk[..first]));
        assert!(seen.contains("text/event-stream"), "{seen}");
        tokio::spawn(send(port, check));
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while seen.matches("event: lab").count() < 2 && tokio::time::Instant::now() < deadline {
            if let Ok(Ok(read)) = tokio::time::timeout(Duration::from_secs(1), stream.read(&mut chunk)).await {
                seen.push_str(&String::from_utf8_lossy(&chunk[..read]));
            }
        }
        assert!(seen.matches("event: lab").count() >= 2, "{seen}");
    }

    #[test]
    fn decodes_query_text() {
        assert_eq!(percent_decode("C%3A%5CUsers%5Cme%5CVoiceFlow+Labs"), "C:\\Users\\me\\VoiceFlow Labs");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%zz"), "%zz");
    }
}
