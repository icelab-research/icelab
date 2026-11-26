package sh.icelab.media

import kotlin.test.Test
import kotlin.test.assertSame
import kotlin.test.assertEquals

class CompatibilityCheck {
    @Test
    fun canonicalImportsShareLegacyRuntimeTypes() {
        assertEquals(icu.raidzero.media.RaidzeroMediaClient::class, IceLabMediaClient::class)
        assertEquals(icu.raidzero.media.Asset::class, Asset::class)
        assertEquals(icu.raidzero.media.RaidzeroMediaException::class, IceLabMediaException::class)
        val error = IceLabMediaException("unauthorized", "invalid key", 401)
        val legacy: icu.raidzero.media.RaidzeroMediaException = error
        assertSame(error, legacy)
        assertEquals("unauthorized", legacy.code)
    }
}
