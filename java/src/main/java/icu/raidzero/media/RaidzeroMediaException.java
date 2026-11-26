package icu.raidzero.media;

import sh.icelab.media.IceLabMediaException;

/** legacy exception name retained for existing callers. */
public class RaidzeroMediaException extends IceLabMediaException {
    public RaidzeroMediaException(String code, String message, int status) {
        super(code, message, status);
    }
}
