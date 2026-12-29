import assert from "node:assert/strict";
import test from "node:test";
import { delimiter } from "node:path";
import { sanitizePath } from "../server/path-env.mjs";

test("sanitizePath 保留正常 PATH 并去重", () => {
  const raw = ["/opt/homebrew/bin", "/usr/bin", "/opt/homebrew/bin", "/bin"].join(delimiter);
  assert.equal(sanitizePath(raw), ["/opt/homebrew/bin", "/usr/bin", "/bin"].join(delimiter));
});

test("sanitizePath 从 oh-my-zsh 警告污染中恢复首个目录", () => {
  const warning = [
    "[oh-my-zsh] Insecure completion-dependent directories detected:",
    "drwxrwxr-x@ 25 ligudian  staff  800 Nov 26  2024 /Users/ligudian/.oh-my-zsh/custom/plugins/zsh-autosuggestions",
    "",
    "[oh-my-zsh] For safety, we will not load completions from these directories until",
    "[oh-my-zsh] you fix their permissions and ownership and restart zsh.",
    "",
  ].join("\n");
  const realPath = ["/Users/ligudian/.local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin"].join(":");
  const polluted = `${warning}${realPath}`;
  assert.equal(sanitizePath(polluted), realPath);
});

test("sanitizePath 丢弃超长、非法组件与含控制字符的项", () => {
  const longComponent = `/${"a".repeat(300)}/bin`;
  const longEntry = `/${"b".repeat(5000)}`;
  const raw = [
    "/usr/bin",
    longComponent,
    longEntry,
    "/tmp/with\nnewline",
    "/opt/homebrew/bin",
  ].join(delimiter);
  assert.equal(sanitizePath(raw), ["/usr/bin", "/opt/homebrew/bin"].join(delimiter));
});

test("sanitizePath 全部无效时回退默认 PATH", () => {
  const raw = ["/" + "x".repeat(500), ""].join(delimiter);
  assert.equal(sanitizePath(raw), "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
  assert.equal(sanitizePath("", "/custom/bin"), "/custom/bin");
});
