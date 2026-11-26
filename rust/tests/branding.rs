use icelab_media::{IceLabMedia, IceLabMediaError, RaidzeroMedia, RaidzeroMediaError};

#[test]
fn client_names_remain_interchangeable() {
    let client = IceLabMedia::new("https://api.example.com", "test-key");
    let legacy_client: RaidzeroMedia = client;
    let _: IceLabMedia = legacy_client;
}

#[test]
fn error_names_remain_interchangeable() {
    let error = IceLabMediaError::Api {
        status: 400,
        code: "invalid_request".into(),
        message: "invalid request".into(),
    };
    let legacy_error: RaidzeroMediaError = error;
    assert!(matches!(
        legacy_error,
        IceLabMediaError::Api { status: 400, .. }
    ));
}
