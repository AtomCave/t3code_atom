# Text generation models

T3 Code uses a language model to write thread titles, branch names, commit messages and pull request descriptions, clean up transcripts and summarize [AI Talkie replies](./voice-input.md#talk-to-your-desktop-with-ai-talkie). Configure the default in **Settings → Threads → Text generation model**. You can choose separate models in **Settings → Source control & issues** and **Settings → Voice**.

By default, a coding agent handles these tasks by starting a session per request. Adding a dedicated **text generator** API is usually much faster and cheaper.

## Add a text generator

Open **Settings → Providers → Text generators → Add generator** (**Add text generator** on mobile; stored per environment; API keys support [Secrets](./secrets.md)):

- **OpenAI** or **Anthropic**: Enter an API key.
- **OpenRouter**: Enter an OpenRouter API key to use any model it serves.
- **Custom (OpenAI-compatible)**: Enter a base URL (e.g. Ollama at `http://localhost:11434/v1` or LM Studio—`localhost` resolves on the environment's server).

Click **Test** beside a model picker to verify the key works, or **Show models** to refresh the catalog. On mobile, **Test** and **Models** are on the generator's own page. Pull the list down to refresh it.

Most tasks switch to the environment's default text generation model if you disable or remove a generator. If you chose a dedicated AI Talkie summary model, playback pauses when that model is unavailable. Choose another model or turn off the separate selection in **Settings → Voice → AI Talkie** on your desktop.

## Limitations

- **Review guides** always require a coding agent (Codex or Claude), not a text generator—choose one under **Settings → Source control & issues → Review guide model**.
- A [managed policy](./managed-policy.md) that restricts providers also disables text generators.
