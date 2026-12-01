package com.local.jury;

import static org.junit.Assert.*;
import java.net.URI;
import org.junit.Test;

public class HttpTransportTest {
    private boolean allowed(String base, String target, boolean full) throws Exception {
        return HttpTransport.sameEndpoint(new URI(base), new URI(target), full);
    }
    @Test public void acceptsSavedHostAndPath() throws Exception {
        assertTrue(allowed("https://example.com/v1", "https://EXAMPLE.com:443/v1/chat/completions", false));
        assertTrue(allowed("http://10.0.2.2:8123/v1/", "http://10.0.2.2:8123/v1/models", false));
    }
    @Test public void blocksChangedOriginAndLookalikePath() throws Exception {
        for (String target : new String[] {"https://evil.example/v1/chat", "http://example.com/v1/chat", "https://example.com:8443/v1/chat", "https://example.com/v10/chat", "https://user@example.com/v1/chat", "https://example.com/v1/chat#x"}) {
            assertFalse(target, allowed("https://example.com/v1", target, false));
        }
    }
    @Test public void blocksTraversalAndEncodedSeparators() throws Exception {
        for (String path : new String[] {"/v1/../private", "/v1/%2e%2e/private", "/v1/%2F..%2Fprivate", "/v1/%5cprivate"}) {
            assertFalse(path, allowed("https://example.com/v1", "https://example.com" + path, false));
        }
    }
    @Test public void fullAddressMustMatchQueryAndPath() throws Exception {
        String url = "https://example.com/chat?version=2";
        assertTrue(allowed(url, url, true));
        assertFalse(allowed(url, "https://example.com/chat?version=3", true));
        assertFalse(allowed(url, "https://example.com/chat/extra?version=2", true));
    }
}
