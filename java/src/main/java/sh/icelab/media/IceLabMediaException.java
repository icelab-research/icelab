package sh.icelab.media;

/** thrown by client methods when the API returns a non-2xx response. */
public class IceLabMediaException extends Exception {
    private final String code;
    private final int status;

    public IceLabMediaException(String code, String message, int status) {
        super(message);
        this.code = code;
        this.status = status;
    }

    public String getCode() { return code; }
    public int getStatus() { return status; }
}
