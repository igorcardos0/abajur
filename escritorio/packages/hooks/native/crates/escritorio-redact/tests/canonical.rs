//! Canonical form Rust × TS (contract §8): runs `canonicalizeRedactRules` of packages/contracts/src/redact-rules.ts
//! (Node ≥ 22.6 type stripping) over the same source file the build embedded and compares the SHA-256 with
//! `RULES_SHA256`, and the bytes with `RULES_JSON`. Skips (with a message) when `node` is not on the PATH.

use std::path::PathBuf;
use std::process::Command;

#[test]
fn canonical_form_equals_typescript() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).ancestors().nth(5).map(PathBuf::from).unwrap_or_default();
    let source = match escritorio_redact::RULES_SOURCE {
        "core" => root.join("packages/core/redact/rules.json"),
        "example" => root.join("packages/contracts/redact/rules.v0.example.json"),
        _ => match option_env!("ESCRITORIO_REDACT_RULES") {
            Some(p) => PathBuf::from(p),
            None => return,
        },
    };
    let module = root.join("packages/contracts/src/redact-rules.ts");
    let url = format!("file:///{}", module.display().to_string().replace('\\', "/").trim_start_matches('/'));
    let script = format!(
        "import {{ readFileSync }} from 'node:fs'; import {{ createHash }} from 'node:crypto';\
         const {{ canonicalizeRedactRules }} = await import({url:?});\
         const c = canonicalizeRedactRules(JSON.parse(readFileSync({src:?}, 'utf8')));\
         process.stdout.write(createHash('sha256').update(c, 'utf8').digest('hex') + '\\n' + c);",
        src = source.display().to_string()
    );
    let mut cmd = Command::new("node");
    #[cfg(windows)]
    {
        // No console window (docs/techlead/tarefas/_regras-paralelo.md §4.1).
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = match cmd.args(["--no-warnings", "--input-type=module", "-e", &script]).current_dir(root.join("packages/contracts")).output() {
        Ok(o) => o,
        Err(e) => {
            println!("node indisponível ({e}): comparação TS pulada");
            return;
        }
    };
    assert!(out.status.success(), "node falhou: {}", String::from_utf8_lossy(&out.stderr));
    let stdout = String::from_utf8(out.stdout).unwrap_or_default();
    let (sha, canonical) = stdout.split_once('\n').unwrap_or(("", ""));
    println!("SHA-256 canônico TS   {sha}\nSHA-256 canônico Rust {}", escritorio_redact::RULES_SHA256);
    assert_eq!(sha, escritorio_redact::RULES_SHA256);
    assert_eq!(canonical, escritorio_redact::RULES_JSON, "forma canônica byte a byte");
}
