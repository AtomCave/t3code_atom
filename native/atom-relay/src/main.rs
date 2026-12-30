use std::{convert::Infallible, env, io, sync::Arc, time::Duration};

use http_body_util::Empty;
use hyper::{
    Method, Request, Response, StatusCode,
    body::{Bytes, Incoming},
    header::{AUTHORIZATION, CONNECTION, UPGRADE},
    server::conn::http1,
    service::service_fn,
    upgrade,
};
use hyper_util::rt::TokioIo;
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{Mutex, Semaphore, mpsc, oneshot},
    time::timeout,
};

const PROTOCOL: &str = "atom-relay-v1";
const MAX_TUNNELS: usize = 64;
const WAIT: Duration = Duration::from_secs(4);

#[cfg(test)]
mod tests;

// A desktop socket waits for one HTTP/1.1 connection, including any WebSocket
// upgrade on it. No application frames, credentials or request URLs are parsed.
type Slot = oneshot::Sender<TcpStream>;
type Requests = Arc<Mutex<mpsc::Receiver<oneshot::Sender<Slot>>>>;

async fn assign(mut client: TcpStream, requests: mpsc::Sender<oneshot::Sender<Slot>>) {
    let (request, slot) = oneshot::channel();
    if requests.try_send(request).is_ok()
        && let Ok(Ok(sender)) = timeout(WAIT, slot).await
    {
        match sender.send(client) {
            Ok(()) => return,
            Err(returned) => client = returned,
        }
    }
    let _ = client
        .write_all(
            b"HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        )
        .await;
}

async fn forward(upgrade: upgrade::OnUpgrade, requests: Requests) -> io::Result<()> {
    let mut desktop = TokioIo::new(upgrade.await.map_err(io::Error::other)?);
    let mut heartbeat = tokio::time::interval(Duration::from_secs(20));
    let mut client = loop {
        tokio::select! {
            _ = desktop.read_u8() => return Ok(()),
            _ = heartbeat.tick() => desktop.write_all(b"P").await?,
            next = async { requests.lock().await.recv().await } => {
                let Some(request) = next else { return Ok(()) };
                let (sender, client) = oneshot::channel();
                if request.send(sender).is_ok() && let Ok(client) = client.await {
                    break client;
                }
            }
        }
    };
    desktop.write_all(b"D").await?;
    tokio::io::copy_bidirectional(&mut desktop, &mut client).await?;
    Ok(())
}

async fn register(
    mut req: Request<Incoming>,
    auth: Arc<str>,
    requests: Requests,
    tunnels: Arc<Semaphore>,
) -> Result<Response<Empty<Bytes>>, Infallible> {
    let mut response = Response::new(Empty::new());
    let header = |name| {
        req.headers()
            .get(name)
            .map_or(&[][..], |value| value.as_bytes())
    };
    let status = if req.method() != Method::GET || req.uri().path() != "/_atom/desktop" {
        StatusCode::NOT_FOUND
    } else if !bool::from(header(AUTHORIZATION).ct_eq(auth.as_bytes())) {
        StatusCode::UNAUTHORIZED
    } else if !header(UPGRADE).eq_ignore_ascii_case(PROTOCOL.as_bytes())
        || !header(CONNECTION).eq_ignore_ascii_case(b"upgrade")
    {
        StatusCode::BAD_REQUEST
    } else if let Ok(permit) = tunnels.try_acquire_owned() {
        let upgrade = upgrade::on(&mut req);
        tokio::spawn(async move {
            let _permit = permit;
            let _ = forward(upgrade, requests).await;
        });
        response
            .headers_mut()
            .insert(CONNECTION, "Upgrade".parse().unwrap());
        response
            .headers_mut()
            .insert(UPGRADE, PROTOCOL.parse().unwrap());
        StatusCode::SWITCHING_PROTOCOLS
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    *response.status_mut() = status;
    Ok(response)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let key = env::var("ATOM_RELAY_KEY")?;
    if key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("ATOM_RELAY_KEY must be 64 hexadecimal characters".into());
    }
    let auth: Arc<str> = format!("Bearer {key}").into();
    let public = TcpListener::bind(("127.0.0.1", 8780)).await?;
    let control = TcpListener::bind(("127.0.0.1", 8781)).await?;
    let (pending, requests) = mpsc::channel(MAX_TUNNELS);
    let requests = Arc::new(Mutex::new(requests));
    let handshakes = Arc::new(Semaphore::new(32));
    let tunnels = Arc::new(Semaphore::new(MAX_TUNNELS));
    eprintln!("Atom relay ready on loopback ports 8780 and 8781");
    loop {
        tokio::select! {
            result = public.accept() => {
                let (client, _) = result?;
                let _ = client.set_nodelay(true);
                tokio::spawn(assign(client, pending.clone()));
            }
            result = control.accept() => {
                let (desktop, _) = result?;
                let Ok(permit) = handshakes.clone().try_acquire_owned() else { continue };
                let _ = desktop.set_nodelay(true);
                let (auth, requests, tunnels) = (auth.clone(), requests.clone(), tunnels.clone());
                tokio::spawn(async move {
                    let _permit = permit;
                    let service = service_fn(move |req| {
                        register(req, auth.clone(), requests.clone(), tunnels.clone())
                    });
                    let conn = http1::Builder::new()
                        .keep_alive(false)
                        .serve_connection(TokioIo::new(desktop), service)
                        .with_upgrades();
                    let _ = timeout(Duration::from_secs(10), conn).await;
                });
            }
        }
    }
}
