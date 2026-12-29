import { defineConfig } from "@playwright/test";

const PORT = 5098;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${PORT}`, viewport: { width: 1280, height: 900 } },
  webServer: {
    command: `uv run flask --app stickermaker run -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/healthz`,
    stderr: "ignore", // Zugriffsprotokoll von Flask
  },
});
