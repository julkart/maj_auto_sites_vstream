/**
 * Environment configuration.
 *
 * Loads the `.env` file once (if present) and validates variables with
 * zod. `mise` already loads `.env` for its tasks; `process.loadEnvFile()`
 * covers direct execution (`node src/...`) from the project root.
 */

import { z } from "zod";

let envFileLoaded = false;

/**
 * Load the `.env` file at the project root, once.
 *
 * A missing file is not an error: the ambient environment (set by mise)
 * is then used as is.
 *
 * @returns {void}
 */
function loadEnvFileOnce() {
  if (envFileLoaded) {
    return;
  }
  try {
    process.loadEnvFile();
  } catch {
    // No .env file: rely on the ambient environment.
  }
  envFileLoaded = true;
}

/**
 * @typedef {Readonly<{
 *   GITHUB_TOKEN?: string,
 *   GITHUB_OWNER: string,
 *   GITHUB_REPO: string,
 * }>} GithubEnv
 */

const githubEnvSchema = z.object({
  /**
   * Optional: public repos can be read unauthenticated
   * (60 requests/hour per IP, 5000/hour with a token).
   */
  GITHUB_TOKEN: z.string().min(1).optional(),
  GITHUB_OWNER: z.string().min(1),
  GITHUB_REPO: z.string().min(1),
});

/**
 * Validate the GitHub environment variables.
 *
 * @returns {GithubEnv} The validated variables.
 * @throws {Error} When a required variable is missing or invalid.
 */
export function loadGithubEnv() {
  loadEnvFileOnce();
  const parsed = githubEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
      .join("; ");
    throw new Error(`invalid GitHub environment: ${details}`);
  }
  return parsed.data;
}
