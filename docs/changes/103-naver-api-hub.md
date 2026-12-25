# #103 Call Naver news search through NAVER API HUB

- The Naver Developers search API moved to NAVER API HUB. The collector now calls `https://naverapihub.apigw.ntruss.com/search/v1/news` with `format=json` and sends the keys as `X-NCP-APIGW-API-KEY-ID` and `X-NCP-APIGW-API-KEY`. The query parameters and the response shape (`items`, `title`, `link`, `originallink`, `pubDate`) are unchanged, so the parser did not change.
- `.env.example` already carries the `@ssm=/sirloinbh/shared/naver-client-*` tags; only the descriptions say NAVER API HUB now. `docs/sources.md` lists the new endpoint and headers.
- Tests: the Naver test checks the new URL, `format=json`, the new headers, and that the old headers are gone.
