// A misconfiguration, as opposed to a runtime failure. The static `code` is what the
// sanitized error log records (see observability.ts), so an operator can tell which setting
// is wrong without any message text or values reaching the logs.
export type ConfigurationCode =
  | "config.better_auth_secret"
  | "config.better_auth_url"
  | "config.better_auth_url_https"
  | "config.require_2fa_flag"
  | "config.rate_limit_relax_flag"
  | "config.database_url";

export class ConfigurationError extends Error {
  constructor(
    public readonly code: ConfigurationCode,
    message: string,
  ) {
    super(message);
    this.name = "ConfigurationError";
  }
}
