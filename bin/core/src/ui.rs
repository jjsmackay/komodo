//! The UI under a base path (`config::base_path`). The built UI links
//! its files from the root of the domain, so Core serves a copy of its
//! `index.html` with the base path in those links, and with a meta tag
//! telling the UI the base path.

use std::{
  os::unix::fs::{DirBuilderExt as _, symlink},
  path::{Path, PathBuf},
  sync::LazyLock,
};

use anyhow::{Context as _, anyhow};
use regex::{Captures, Regex};

/// The directory Core serves the UI from.
pub enum ServedUi {
  /// The built UI as it is.
  Built(String),
  /// A directory made at startup, removed when this is dropped: the
  /// edited index, and links to everything else of the built UI.
  Edited(TempDir),
}

impl ServedUi {
  /// Without a `base_path` this is `ui_path` itself. So it is when
  /// `ui_path` has no index: `serve_static_ui` logs that, and Core
  /// serves its api.
  pub fn new(
    ui_path: &str,
    base_path: &str,
  ) -> anyhow::Result<ServedUi> {
    if base_path.is_empty() {
      return Ok(ServedUi::Built(ui_path.to_string()));
    }
    let index = Path::new(ui_path).join("index.html");
    let html = match std::fs::read_to_string(&index) {
      Ok(html) => html,
      Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
        return Ok(ServedUi::Built(ui_path.to_string()));
      }
      Err(e) => {
        return Err(e)
          .with_context(|| format!("Failed to read {index:?}"));
      }
    };
    let html = edit_index(&html, base_path).with_context(|| {
      format!(
        "Failed to add the base path '{base_path}' to {index:?}"
      )
    })?;
    let dir = TempDir::new()?;
    fill_edited_dir(dir.path(), ui_path, &html).with_context(
      || format!("Failed to set up the UI in {:?}", dir.path()),
    )?;
    Ok(ServedUi::Edited(dir))
  }

  pub fn path(&self) -> &str {
    match self {
      ServedUi::Built(path) => path,
      ServedUi::Edited(dir) => &dir.0,
    }
  }
}

/// Writes the edited index to `dir`, and links every other entry of
/// `ui_path` there.
fn fill_edited_dir(
  dir: &Path,
  ui_path: &str,
  html: &str,
) -> anyhow::Result<()> {
  // The links are read from `dir`: absolute paths.
  let ui_path = std::path::absolute(ui_path)?;
  for entry in std::fs::read_dir(ui_path)? {
    let entry = entry?;
    if entry.file_name() != "index.html" {
      symlink(entry.path(), dir.join(entry.file_name()))?;
    }
  }
  std::fs::write(dir.join("index.html"), html)?;
  Ok(())
}

/// A new directory only Core's user can open, removed on drop.
pub struct TempDir(String);

impl TempDir {
  fn new() -> anyhow::Result<TempDir> {
    let path: PathBuf = std::env::temp_dir()
      .join(format!("komodo-ui-{}", uuid::Uuid::new_v4()));
    // Fails if it exists already.
    std::fs::DirBuilder::new()
      .mode(0o700)
      .create(&path)
      .with_context(|| {
        format!(
          "Failed to create {path:?}. With a path in 'host' (KOMODO_HOST), Core needs a writable temp directory"
        )
      })?;
    let path = path
      .into_os_string()
      .into_string()
      .map_err(|path| anyhow!("{path:?} is not valid UTF-8"))?;
    Ok(TempDir(path))
  }

  fn path(&self) -> &Path {
    Path::new(&self.0)
  }
}

impl Drop for TempDir {
  fn drop(&mut self) {
    // Removes the links, not what they point to.
    let _ = std::fs::remove_dir_all(&self.0);
  }
}

/// The index page `html` for `base_path`: every `href` and `src` from
/// the root of the domain (`/assets/..`, not `//host/..` or a full
/// url) gets it in front, and `<head>` a `base-path` meta tag with it.
/// An error when there is no `<head>`, or no script to edit: the UI
/// wouldn't load.
pub fn edit_index(
  html: &str,
  base_path: &str,
) -> anyhow::Result<String> {
  static TAG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
      r#"(?i)<([a-z][a-z0-9-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>"#,
    )
    .expect("Invalid tag regex")
  });
  static ROOT_LINK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(\s(?:href|src)\s*=\s*["'])/([^/])"#)
      .expect("Invalid link regex")
  });
  let mut has_head = false;
  let mut has_script = false;
  let html = TAG.replace_all(html, |tag: &Captures| {
    let mut edited = ROOT_LINK
      .replace_all(&tag[0], |link: &Captures| {
        format!("{}{base_path}/{}", &link[1], &link[2])
      })
      .into_owned();
    if tag[1].eq_ignore_ascii_case("script") && edited != tag[0] {
      has_script = true;
    }
    if tag[1].eq_ignore_ascii_case("head") && !has_head {
      has_head = true;
      edited.push_str(&format!(
        "\n    <meta name=\"base-path\" content=\"{base_path}\" />"
      ));
    }
    edited
  });
  if !has_head {
    return Err(anyhow!("It has no <head>"));
  }
  if !has_script {
    return Err(anyhow!(
      "It has no script with a src starting with '/'"
    ));
  }
  Ok(html.into_owned())
}

#[cfg(test)]
mod tests {
  use axum::http::StatusCode;

  use super::*;

  const INDEX: &str = r#"<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" href="/favicon.svg" />
    <link rel="manifest" href="/manifest.json" />
    <link rel="stylesheet" href="//cdn.example.com/a.css">
    <link rel="stylesheet" href="https://cdn.example.com/b.css">
    <link rel="stylesheet" href="relative.css">
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
    <link rel="stylesheet" crossorigin href='/assets/index-abc.css'>
  </head>
  <body>
    <header>a > b, /assets/text</header>
    <a href="/">Home</a>
  </body>
</html>
"#;

  #[test]
  fn root_links_get_the_base_path_and_the_rest_is_kept() {
    let expected = r#"<!DOCTYPE html>
<html lang="en">
  <head>
    <meta name="base-path" content="/tools/komodo" />
    <meta charset="UTF-8" />
    <link rel="icon" href="/tools/komodo/favicon.svg" />
    <link rel="manifest" href="/tools/komodo/manifest.json" />
    <link rel="stylesheet" href="//cdn.example.com/a.css">
    <link rel="stylesheet" href="https://cdn.example.com/b.css">
    <link rel="stylesheet" href="relative.css">
    <script type="module" crossorigin src="/tools/komodo/assets/index-abc.js"></script>
    <link rel="stylesheet" crossorigin href='/tools/komodo/assets/index-abc.css'>
  </head>
  <body>
    <header>a > b, /assets/text</header>
    <a href="/tools/komodo/">Home</a>
  </body>
</html>
"#;
    assert_eq!(edit_index(INDEX, "/tools/komodo").unwrap(), expected);
  }

  #[test]
  fn an_index_which_cant_be_edited_is_an_error() {
    let no_head = INDEX.replace("<head>", "");
    let error = edit_index(&no_head, "/komodo").unwrap_err();
    assert!(error.to_string().contains("<head>"), "{error}");
    for src in ["", "//cdn.example.com/a.js", "./assets/a.js"] {
      let html = INDEX.replace("/assets/index-abc.js", src);
      let error = edit_index(&html, "/komodo").unwrap_err();
      assert!(error.to_string().contains("script"), "{error}");
    }
  }

  /// A built UI, with or without its index.
  fn built_ui(index: Option<&str>) -> TempDir {
    let dir = TempDir::new().unwrap();
    std::fs::create_dir(dir.path().join("assets")).unwrap();
    std::fs::write(
      dir.path().join("assets/index-abc.js"),
      "console.log(1)",
    )
    .unwrap();
    std::fs::write(dir.path().join("favicon.svg"), "<svg/>").unwrap();
    if let Some(index) = index {
      std::fs::write(dir.path().join("index.html"), index).unwrap();
    }
    dir
  }

  struct Got {
    status: StatusCode,
    cache_control: Option<String>,
    etag: Option<String>,
    body: String,
  }

  /// What Core answers on each of `paths`, serving `ui_path`.
  async fn get(ui_path: &str, paths: &[&str]) -> Vec<Got> {
    let listener =
      tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = crate::api::app(ui_path);
    let server =
      tokio::spawn(async move { axum::serve(listener, app).await });
    let client =
      reqwest::Client::builder().no_proxy().build().unwrap();
    let mut answers = Vec::new();
    for path in paths {
      let res = client
        .get(format!("http://{addr}{path}"))
        .send()
        .await
        .unwrap();
      let header = |name: &str| {
        res
          .headers()
          .get(name)
          .map(|value| value.to_str().unwrap().to_string())
      };
      answers.push(Got {
        status: res.status(),
        cache_control: header("cache-control"),
        etag: header("etag"),
        body: res.text().await.unwrap(),
      });
    }
    server.abort();
    answers
  }

  const INDEX_PATHS: [&str; 3] = ["/", "/index.html", "/stacks/abc"];

  #[tokio::test]
  async fn the_ui_is_served_with_the_base_path_in_its_index() {
    let built = built_ui(Some(INDEX));
    let served =
      ServedUi::new(built.path().to_str().unwrap(), "/komodo")
        .unwrap();
    let edited = edit_index(INDEX, "/komodo").unwrap();
    let mut etags = Vec::new();
    for got in get(served.path(), &INDEX_PATHS).await {
      assert_eq!(got.status, StatusCode::OK);
      assert_eq!(got.body, edited);
      assert_eq!(got.cache_control.as_deref(), Some("no-cache"));
      etags.push(got.etag.unwrap());
    }
    // Its own content's, not the built index's.
    let unedited = get(built.path().to_str().unwrap(), &["/"]).await;
    assert!(etags.iter().all(|etag| *etag == etags[0]));
    assert_ne!(Some(&etags[0]), unedited[0].etag.as_ref());

    let files =
      ["/assets/index-abc.js", "/favicon.svg", "/assets/no"];
    let files = get(served.path(), &files).await;
    assert_eq!(files[0].body, "console.log(1)");
    assert_eq!(
      files[0].cache_control.as_deref(),
      Some("public, max-age=31536000, immutable")
    );
    assert_eq!(files[1].body, "<svg/>");
    assert_eq!(files[2].status, StatusCode::NOT_FOUND);

    // Private, and gone with Core. The built UI stays.
    let dir = PathBuf::from(served.path());
    use std::os::unix::fs::PermissionsExt as _;
    let mode = std::fs::metadata(&dir).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o700);
    drop(served);
    assert!(!dir.exists());
    assert!(built.path().join("assets/index-abc.js").exists());
  }

  #[tokio::test]
  async fn the_built_ui_is_served_as_is_without_a_base_path() {
    let built = built_ui(Some(INDEX));
    let ui_path = built.path().to_str().unwrap();
    let served = ServedUi::new(ui_path, "").unwrap();
    assert_eq!(served.path(), ui_path);
    for got in get(served.path(), &INDEX_PATHS).await {
      assert_eq!(got.status, StatusCode::OK);
      assert_eq!(got.body, INDEX);
      assert_eq!(got.cache_control.as_deref(), Some("no-cache"));
    }
  }

  #[tokio::test]
  async fn without_an_index_the_api_is_served() {
    let built = built_ui(None);
    let served =
      ServedUi::new(built.path().to_str().unwrap(), "/komodo")
        .unwrap();
    let got = get(served.path(), &["/", "/version"]).await;
    assert_eq!(got[0].status, StatusCode::NOT_FOUND);
    assert_eq!(got[1].status, StatusCode::OK);
    assert_eq!(got[1].body, env!("CARGO_PKG_VERSION"));
  }

  #[test]
  fn an_index_which_cant_be_edited_is_named() {
    let built = built_ui(Some("<html></html>"));
    let Err(error) =
      ServedUi::new(built.path().to_str().unwrap(), "/komodo")
    else {
      panic!("The UI was set up");
    };
    let error = format!("{error:#}");
    assert!(error.contains("index.html"), "{error}");
    assert!(error.contains("<head>"), "{error}");
  }
}
