# Stop reading a feed body at the size limit (#91)

- `collect/http.ts`: the body is read in chunks and the read stops with an error once it passes the limit, so a response without `content-length` is not held whole in memory. The limit is now counted in bytes (it was characters after the full read). `createHttp` takes the limit as a second argument for tests.
- `backend/test/collect.test.ts`: a declared oversize body, an endless chunked body (reading stops early) and a body that fits (multi-byte text decoded intact).
