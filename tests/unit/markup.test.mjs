import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkMarkup } from "../../popup/tools/markup.js";

const DOCTYPE = "<!DOCTYPE html>";

// Short form of the errors: type, tag, outer tag or attribute
const check = (html) =>
  checkMarkup(DOCTYPE + html).map(({ type, tag, outer, attribute }) =>
    [type, tag, outer || attribute].filter(Boolean).join(" ")
  );

describe("markup checkMarkup", () => {
  const INVALID = {
    "<div><p>a</p>": ["unclosed div"],
    "<p>a</p></div>": ["stray div"],
    "<p>a</p></p>": ["stray p"],
    "<br></br>": ["stray br"],
    "<section><div>a</section>": ["unclosed div"],
    "<ul><li><div>a<li>b</ul>": ["unclosed div"],
    "<b><i>a</b></i>": ["wrongOrder i b"],
    "<span><p>a</span></p>": ["wrongOrder p span"],
    "<h2>a</h3>": ["wrongEnd h3 h2"],
    "<p>a<div>b</div>c</p>": ["closedEarly div p"],
    "<p><b><div><div>a</div></div></b></p>": ["closedEarly div p"],
    "<head><img src=a><meta name=b></head>": ["closedEarly img head"],
    "<a href=1>a<a href=2>b</a></a>": ["nested a a"],
    "<table>a<tr><td>b</table>": ["textInTable"],
    "<table><tr><div>a</div><td>b</table>": ["inTable div"],
    "<div><td>a</td><td>b</td></div>": ["outsideTable td"],
    "<tr><td>a</td></tr>": ["outsideTable tr"],
    "<table><tr><td>a</table><tbody><tr><td>b</tbody>": ["outsideTable tbody"],
    "<div><col><p>a</p></div>": ["outsideTable col"],
    '<a href="/a>b</a><p class="c">d</p>': ["quote a"],
    '<a href=/a">b</a>': ["quote a"],
    '<a title="say "hi" now">a</a>': ["quote a"],
    '<div class="a>b</div>': ["quote div"],
    '<a href="/a"class="b">c</a>': ["noSpace a"],
    '<p class="a" CLASS="b">c</p>': ["duplicateAttribute p class"],
    "<div <p>a</p></div>": ["openTag div"],
    "<p>a</p><!-- b": ["comment"],
    "<style>a": ["unclosed style"],
    "<svg><g><circle></g></svg>": ["unclosed circle"],
  };
  for (const [html, expected] of Object.entries(INVALID)) {
    it(`reports ${html}`, () => assert.deepEqual(check(html), expected));
  }

  const VALID = [
    "<html><head><title>a<b</title></head><body>a</body></html>",
    "<title>a</title><p>b<p>c<ul><li>d<li>e<ul><li>f</ul></ul>",
    "<p>a<div>b</div><p>c",
    "<dl><dt>a<dd>b<dt>c</dl><select><optgroup label=a><option>b<optgroup label=c></select>",
    "<table><caption>a<colgroup><col><thead><tr><th>b<tbody><tr><td>c<td>d<tr><td>e</table>",
    "<table><tr><td><table><tr><td>a</table><p>b</table>",
    "<table><tr><td>a</td></tr><input type=hidden><script></script></table>",
    "<table><tr><td><div><p>a</p></div><td>b<tfoot><tr><th>c</table><p>d",
    "<svg><td></td></svg><template><td>a</td></template>",
    "<p><button><div>a</div></button></p>",
    `<a @click='b' :class="{c:1}" [d]=e (f)="g > h" hidden>i</a>`,
    "<script>if (a<b) { '</div>' } <!-- <script></script> --></script>",
    "<svg><title>a</title><path d='b'/><foreignObject><p>c</foreignObject></svg>",
    "<svg><style><![CDATA[ a > b </g> ]]></style></svg>",
    "<noscript><img src=a></noscript><textarea><div></textarea><iframe><p></iframe>",
    "<template><tr><td>a</template><!--> <!----><!-- a > b --><ruby>a<rp>(<rt>b<rp>)</ruby>",
    "a < b & c <3 <br/><img src=a alt=''/><my-tag></my-tag>",
  ];
  for (const html of VALID) {
    it(`accepts ${html}`, () => assert.deepEqual(check(html), []));
  }

  it("needs a doctype before the content", () => {
    const types = (html) => checkMarkup(html).map((e) => e.type);
    assert.deepEqual(types("<p>a</p>"), ["doctype"]);
    assert.deepEqual(types("<p>a</p><!DOCTYPE html>"), ["doctype"]);
    assert.deepEqual(types("\ufeff<?xml version='1.0'?><!-- a -->\n<!doctype HTML><p>a</p>"), []);
  });

  it("gives the place and the part of the source, in the order of the source", () => {
    const errors = checkMarkup(`${DOCTYPE}\n<main>\n  <div class="a">\n    <p>b</i></p>\n</main>`);
    assert.deepEqual(
      errors.map(({ type, line, column, snippet }) => [type, line, column, snippet]),
      [
        ["unclosed", 3, 3, '<div class="a"> <p>b</i></p> </main>'],
        ["stray", 4, 9, "<p>b</i></p> </main>"],
      ]
    );
  });

  it("stays fast with extreme input", () => {
    const startedAt = performance.now();
    for (const html of [
      "<div>",
      "</p>",
      '<a b="',
      "<table>x",
      "<p><b><div>",
      "<b><i></b></i>",
      "<tr><td>",
      "<b><td>",
    ]) {
      checkMarkup(html.repeat(50_000));
    }
    assert.ok(performance.now() - startedAt < 5000);
  });
});
