use anyhow::anyhow;

/// The path of `host` (KOMODO_HOST) Komodo is served under, eg.
/// `/komodo` for `https://example.com/komodo`: the reverse proxy in
/// front of Core strips it. Empty without one, otherwise it starts
/// with `/` and has no `/` at the end.
///
/// Its segments are limited to the characters a url never encodes:
/// the path goes into the index page and the browser's urls as it is.
///
/// A `host` without a path to read (not a url, or one without a host
/// like `localhost:9120`) has none, Core starts with it either way.
pub fn base_path_of(host: &str) -> anyhow::Result<String> {
  let Ok(url) = url::Url::parse(host) else {
    return Ok(String::new());
  };
  if !url.has_host() {
    return Ok(String::new());
  }
  let path = url.path();
  if path.is_empty() || path == "/" {
    return Ok(String::new());
  }
  let path = path.strip_suffix('/').unwrap_or(path);
  let valid = path.split('/').skip(1).all(|segment| {
    !segment.is_empty()
      && segment.chars().all(|c| {
        c.is_ascii_alphanumeric()
          || matches!(c, '.' | '_' | '~' | '-')
      })
  });
  if path.is_empty() || !valid {
    return Err(anyhow!(
      "Invalid 'host' (KOMODO_HOST): can't serve Komodo under the path '{}'. Each part between the '/' must be non-empty, and use only letters, digits, '.', '_', '~' and '-'",
      url.path()
    ));
  }
  Ok(path.to_string())
}

/// `host` as Core uses it: with a base path the `/` at its end is
/// dropped, since every link is made by adding a path to it. Without
/// one it is left as given: the callback urls registered with login
/// providers are made from it.
pub fn normalize_host(host: String) -> anyhow::Result<String> {
  if base_path_of(&host)?.is_empty() {
    return Ok(host);
  }
  let trimmed = host.trim();
  Ok(trimmed.strip_suffix('/').unwrap_or(trimmed).to_string())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_base_path_is_the_path_of_the_host() {
    for (host, base_path, used) in [
      (
        "https://example.com/komodo",
        "/komodo",
        "https://example.com/komodo",
      ),
      (
        "https://example.com/komodo/",
        "/komodo",
        "https://example.com/komodo",
      ),
      (
        "https://example.com/tools/komodo",
        "/tools/komodo",
        "https://example.com/tools/komodo",
      ),
      (
        "http://10.0.0.5:9120/a.b_c~d-E9/",
        "/a.b_c~d-E9",
        "http://10.0.0.5:9120/a.b_c~d-E9",
      ),
      // No path: the host is used as it was given.
      ("https://example.com", "", "https://example.com"),
      ("https://example.com/", "", "https://example.com/"),
      // Not a url with a host.
      ("", "", ""),
      ("not a url/komodo/", "", "not a url/komodo/"),
      ("localhost:9120/komodo/", "", "localhost:9120/komodo/"),
    ] {
      assert_eq!(base_path_of(host).unwrap(), base_path, "{host}");
      assert_eq!(normalize_host(host.into()).unwrap(), used);
    }
  }

  #[test]
  fn an_unusable_path_is_refused_naming_the_setting() {
    for host in [
      "https://example.com/a//b",
      "https://example.com//",
      "https://example.com/komodo//",
      "https://example.com/a%20b",
      "https://example.com/a b",
      "https://example.com/a\"b",
      "https://example.com/a$b",
      "https://example.com/ü",
    ] {
      let error = normalize_host(host.into()).unwrap_err();
      assert!(error.to_string().contains("KOMODO_HOST"), "{error}");
    }
  }
}
