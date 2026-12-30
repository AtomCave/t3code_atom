use super::*;
use tokio::io::{AsyncBufReadExt, BufReader, DuplexStream, duplex};

async fn connect(key: &str, requests: Requests) -> (String, BufReader<DuplexStream>) {
    let (mut host, server) = duplex(4096);
    let permits = Arc::new(Semaphore::new(1));
    tokio::spawn(async move {
        let service = service_fn(move |req| {
            register(req, "Bearer test".into(), requests.clone(), permits.clone())
        });
        http1::Builder::new()
            .keep_alive(false)
            .serve_connection(TokioIo::new(server), service)
            .with_upgrades()
            .await
            .unwrap();
    });
    host.write_all(format!(
        "GET /_atom/desktop HTTP/1.1\r\nHost: relay.example.com\r\nAuthorization: Bearer {key}\r\nConnection: Upgrade\r\nUpgrade: {PROTOCOL}\r\n\r\n"
    ).as_bytes()).await.unwrap();
    let mut reader = BufReader::new(host);
    let mut header = String::new();
    while !header.ends_with("\r\n\r\n") {
        assert_ne!(reader.read_line(&mut header).await.unwrap(), 0);
    }
    (header, reader)
}

#[tokio::test]
async fn only_authenticated_tunnel_receives_the_unmodified_stream() {
    timeout(WAIT, async {
        let (pending, requests) = mpsc::channel(1);
        let requests = Arc::new(Mutex::new(requests));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (server, _) = listener.accept().await.unwrap();
        tokio::spawn(assign(server, pending));
        let (denied, _) = connect("wrong", requests.clone()).await;
        assert!(denied.starts_with("HTTP/1.1 401"));
        let (accepted, mut host) = connect("test", requests).await;
        assert!(accepted.starts_with("HTTP/1.1 101"));

        client.write_all(b"PDD\x00\xff").await.unwrap();
        let mut start = host.read_u8().await.unwrap();
        while start == b'P' {
            start = host.read_u8().await.unwrap();
        }
        assert_eq!(start, b'D');
        let mut bytes = [0; 5];
        host.read_exact(&mut bytes).await.unwrap();
        assert_eq!(&bytes, b"PDD\x00\xff");
        host.get_mut().write_all(b"reply").await.unwrap();
        client.read_exact(&mut bytes).await.unwrap();
        assert_eq!(&bytes, b"reply");
    })
    .await
    .unwrap();
}
