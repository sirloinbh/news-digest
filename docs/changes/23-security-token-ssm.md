# Read the GitHub security token from SSM (#23)

`GITHUB_SECURITY_TOKEN` had no SSM path, so the token would have been typed into the server `.env`. The deploy reads every key with an `@ssm=` tag, so the token can live in SSM like the other source keys.

- `.env.example`: the path `/sirloinbh/news-digest/github-security-token`, and the four read permissions the token needs.

User step (#23): make the token and store it at that path. Until then the two checks skip, and the deploy only warns that it could not read the key.
