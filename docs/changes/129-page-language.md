# Page language

- `frontend/index.html` declares `lang="en"`, the language of the menus and labels. It said Korean, so a screen reader read the English text with a Korean voice.
- The Korean summaries on the feed and briefing pages carry `lang="ko"`. Titles of stories and job posts can be Korean or English: `SourceText` marks a title that has Hangul.
- The central standards check will require this attribute (sirloinbh/project-standards#1804).
