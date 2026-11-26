package sh.icelab.media;

/** base exception for ice lab API failures, including legacy client failures. */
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
