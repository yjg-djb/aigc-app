import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Exercise the exact embedded helper delivered to the server, without invoking
// its database, compiler, Node process, network or any model provider.
const source = readFileSync("ops/display-repair/native-followup-diagnostic-v3.py", "utf8");
const helper = source.slice(source.indexOf("const targetRef="), source.indexOf("console.log(JSON.stringify({kind:'live_compiler'"));
const contexts = new Function(`${helper}; return triggerContexts;`)() as (
  value: string, ref: string, fingerprint: string, path: string,
) => {text: string; leftTruncated: boolean; rightTruncated: boolean}[];
const ref = "be5f59a484f0", fingerprint = "9077c16de768a2377823f43cae47686b5726e5af87df5dc15e9e3ac28812a96c";
const path = "$.creative_agent.creative.text";

it("limits the context to the exact known native test and creative text field", () => {
  expect(contexts("不要添加品牌商标。", ref, fingerprint, path)).toEqual([
    {text:"不要添加品牌商标。", leftTruncated:false, rightTruncated:false},
  ]);
  expect(contexts("other private 商标", "other-test", fingerprint, path)).toEqual([]);
  expect(contexts("other private 商标", ref, "changed-input", path)).toEqual([]);
  expect(contexts("other private 商标", ref, fingerprint, "$.other")).toEqual([]);
});

it("bounds snippet count/length and redacts identifiers, emails and links", () => {
  const value = "商标 private@example.com https://example.com/test，商标 80000000-0000-4000-8000-000000000001 商标";
  const result = contexts(value, ref, fingerprint, path);
  expect(result).toHaveLength(2);
  expect(result.every(item=>item.text.length<=82)).toBe(true);
  const encoded = JSON.stringify(result);
  expect(encoded).not.toContain("private@example.com");
  expect(encoded).not.toContain("https://example.com/test");
  expect(encoded).not.toContain("80000000-0000-4000-8000-000000000001");
  expect(result[0]?.rightTruncated).toBe(true);
});
