import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOWED_TAGS, createHtmlFilter, filterHtml } from './safeHtml.js';
import { inspectOutput } from './safeHtml.testing.js';

const options = {
  resolveLink: (href) => (/^(https?:|mailto:|#)/i.test(href) ? href : `file:///docs/${href}`),
  resolveImage: (src) => (/^(https?:|data:)/i.test(src) ? src : `mdasset://localhost/docs/${src}?v=1`)
};
const filter = (html) => filterHtml(html, options);

// Every vector must come out as nothing but allowed tags with allowed attributes.
function assertSafe(source, expected) {
  const html = filter(source);
  assert.deepEqual(inspectOutput(html), [], `${JSON.stringify(source)} -> ${html}`);
  if (expected !== undefined) assert.equal(html, expected, JSON.stringify(source));
  return html;
}

test('the allowlist is the issue\'s list and nothing else', () => {
  const expected = (
    'details summary p div span br hr h1 h2 h3 h4 h5 h6 blockquote pre code ul ol li dl dt dd ' +
    'a b strong i em u s del ins mark kbd sub sup small abbr q cite samp var img picture source ' +
    'table thead tbody tfoot tr th td caption'
  ).split(' ');
  assert.deepEqual(Object.keys(ALLOWED_TAGS).sort(), expected.sort());
});

test('keeps allowed tags and escapes the text between them', () => {
  assertSafe('Press <kbd>Ctrl</kbd> + <kbd>C</kbd>', 'Press <kbd>Ctrl</kbd> + <kbd>C</kbd>');
  assertSafe('H<sub>2</sub>O and x<sup>2</sup>', 'H<sub>2</sub>O and x<sup>2</sup>');
  assertSafe('a<br>b<br/>c<hr>', 'a<br>b<br>c<hr>');
  assertSafe('1 < 2 > 0 & "q"', '1 &lt; 2 &gt; 0 &amp; &quot;q&quot;');
  assertSafe('&copy; &amp; &#169; &#xA9;', '&copy; &amp; &#169; &#xA9;');
});

test('tag and attribute names are case-insensitive, and rebuilt from scratch', () => {
  assertSafe('<KBD>x</KBD>', '<kbd>x</kbd>');
  assertSafe('<DeTaIlS OPEN><SuMmArY>t</sUmMaRy></DETAILS>', '<details class="html-details" open=""><summary>t</summary></details>');
  assertSafe('<span   title = "a"   >x</span >', '<span>x</span>');
});

test('hides comments completely', () => {
  assertSafe('<!-- a hidden note -->', '');
  assertSafe('a <!-- x --> b', 'a  b');
  assertSafe('<!--\nmulti\n\nline <b>bold</b> <script>alert(1)</script>\n-->after', 'after');
  assertSafe('<!---->x<!-->y<!--->z', 'xyz');
  assertSafe('<!-- unterminated <b>x</b>', '');
  assertSafe('<!--[if IE]><script>alert(1)</script><![endif]-->ok', 'ok');
  assertSafe('<![if !IE]>shown<![endif]>', 'shown');
  assertSafe('<![CDATA[ <script>alert(1)</script> ]]>x', 'x');
  assertSafe('<?php echo 1 ?>x', 'x');
  assertSafe('<!DOCTYPE html>x', 'x');
  assertSafe('<!-- a -- b --><b>x</b>', '<b>x</b>');
  assertSafe('<!-- a --!> <script>alert(1)</script> -->z', 'z');
});

test('drops disallowed tags but keeps their text', () => {
  assertSafe('<font color="red">warm</font>', 'warm');
  assertSafe('<form action="/x"><button>Go</button></form>', 'Go');
  assertSafe('<center>middle</center>', 'middle');
  assertSafe('<link rel="stylesheet" href="x.css"><meta http-equiv="refresh" content="0"><base href="//evil/">text', 'text');
  assertSafe('<input value=x onfocus=alert(1) autofocus>', '');
});

test('drops the content of script-like and embedding elements', () => {
  for (const tag of ['script', 'style', 'iframe', 'object', 'noscript', 'template', 'textarea', 'title', 'xmp', 'noembed', 'noframes', 'select', 'svg', 'math', 'applet', 'video', 'audio', 'canvas']) {
    assertSafe(`before<${tag}>inner <b>x</b> text</${tag}>after`, 'beforeafter');
  }
  // <plaintext> has no end tag in HTML; with none here it is shown as text (see the next test).
  assertSafe('a<plaintext>text <b>x</b>', 'a&lt;plaintext&gt;text <b>x</b>');
  assertSafe('a<embed src="x.swf">b', 'ab');
  assertSafe('<script src=x></script>y', 'y');
  assertSafe('<SCRIPT>alert(1)</SCRIPT>y', 'y');
  assertSafe('<svg><svg></svg><b>still dropped</b></svg>y', 'y');
  assertSafe('<style>@import url(//evil/x.css);</style>y', 'y');
});

test('an unclosed dropping element is shown as text and swallows nothing', () => {
  // With no end tag anywhere, the tag is a typo or an example: it never becomes an element.
  assertSafe('<script>alert(1)<b>x</b>', '&lt;script&gt;alert(1)<b>x</b>');
  assertSafe('a<iframe src=x>b', 'a&lt;iframe src=x&gt;b');
  // With an end tag later, what lies between is still dropped.
  assertSafe('a<iframe src=x>b</iframe>c', 'ac');
});

test('balances tags: stray end tags are dropped, open tags closed in order', () => {
  assertSafe('</div></details></p></span>', '');
  assertSafe('<b>x', '<b>x</b>');
  assertSafe('<details><summary>t</summary><div><p>x', '<details class="html-details"><summary>t</summary><div><p>x</p></div></details>');
  assertSafe('<b><i>x</b>y</i>', '<b><i>x</i></b>y');
  assertSafe('<div><span></div>text</span>', '<div><span></span></div>text');
});

test('balances a filter that is scanned in several pieces', () => {
  const split = (parts) => {
    const f = createHtmlFilter(options);
    return parts.map((part) => f.scan(part)).join('') + f.finish();
  };
  assert.equal(split(['<details>', 'inside', '</details>']), '<details class="html-details">inside</details>');
  assert.equal(split(['<details>', 'inside']), '<details class="html-details">inside</details>');
  assert.equal(split(['</details>', 'x']), 'x');
  assert.equal(split(['<script>', 'alert(1)', '</script>', 'ok']), 'ok');
});

test('tables are wrapped like Markdown tables and keep their structure', () => {
  assertSafe(
    '<table><thead><tr><th colspan="2" align="center">h</th></tr></thead><tbody><tr><td rowspan=2>a</td><td>b</td></tr></tbody></table>',
    '<div class="markdown-table-wrapper"><table><thead><tr><th colspan="2" align="center">h</th></tr></thead><tbody><tr><td rowspan="2">a</td><td>b</td></tr></tbody></table></div>'
  );
  assertSafe('<table><tr><td>a<td>b<tr><td>c</table>', '<div class="markdown-table-wrapper"><table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table></div>');
  assertSafe('<td>loose</td><tr>row</tr><li>item</li><summary>s</summary><source srcset="a.png">', 'looserowitems');
  assertSafe('<ul><li>a<li>b</ul>', '<ul><li>a</li><li>b</li></ul>');
  assertSafe('<dl><dt>t<dd>d</dl>', '<dl><dt>t</dt><dd>d</dd></dl>');
});

test('images and pictures', () => {
  assertSafe(
    '<img src="logo.png" alt="Logo" width="120" height=60 title="T" align="center">',
    '<img src="mdasset://localhost/docs/logo.png?v=1" alt="Logo" title="T" width="120" height="60" align="center">'
  );
  assertSafe('<img src="https://example.com/a.png?x=1&amp;y=2">', '<img src="https://example.com/a.png?x=1&amp;y=2">');
  assertSafe(
    '<picture><source media="(prefers-color-scheme: dark)" srcset="dark.png"><img src="light.png" alt=""></picture>',
    '<picture><source srcset="mdasset://localhost/docs/dark.png?v=1" media="(prefers-color-scheme: dark)"><img src="mdasset://localhost/docs/light.png?v=1" alt=""></picture>'
  );
  assertSafe('<img alt="no source">', '');
  assertSafe('<img src="javascript:alert(1)">', '');
  assertSafe('<img src="a.png" width="12px" height="1e3">', '<img src="mdasset://localhost/docs/a.png?v=1" width="12">');
  assertSafe('<img src="a.png" align="evil">', '<img src="mdasset://localhost/docs/a.png?v=1">');
  assertSafe(
    '<picture><source srcset="a.png 1x, b.png 2x, javascript:x 3x, c.png bad"><img src="a.png"></picture>',
    '<picture><source srcset="mdasset://localhost/docs/a.png?v=1 1x, mdasset://localhost/docs/b.png?v=1 2x"><img src="mdasset://localhost/docs/a.png?v=1"></picture>'
  );
  assertSafe('<picture><source srcset="x.png 1x,y.png 2w"></picture>', '<picture><source srcset="mdasset://localhost/docs/x.png?v=1 1x, mdasset://localhost/docs/y.png?v=1 2w"></picture>');
});

test('links', () => {
  assertSafe('<a href="https://example.com/a?b=1&amp;c=2" title="T">x</a>', '<a href="https://example.com/a?b=1&amp;c=2" title="T" rel="noreferrer">x</a>');
  assertSafe('<a href="other.md#sec">x</a>', '<a href="file:///docs/other.md#sec" rel="noreferrer">x</a>');
  assertSafe('<a href="#top">x</a>', '<a href="#top" rel="noreferrer">x</a>');
  assertSafe('<a href="mailto:a@b.c">x</a>', '<a href="mailto:a@b.c" rel="noreferrer">x</a>');
  assertSafe('<a href="" target="_blank" rel="opener" class="callout" style="x:y">x</a>', '<a rel="noreferrer">x</a>');
  assertSafe('<a href="a.md" href="javascript:alert(1)">x</a>', '<a href="file:///docs/a.md" rel="noreferrer">x</a>');
  assertSafe('<a href="javascript:alert(1)" href="a.md">x</a>', '<a rel="noreferrer">x</a>');
});

test('ids and anchors get a prefix, so a document cannot take the app\'s ids', () => {
  assertSafe('<a name="top"></a>', '<a id="user-content-top" rel="noreferrer"></a>');
  assertSafe('<h2 id="intro">x</h2>', '<h2 id="user-content-intro">x</h2>');
  assertSafe('<div id="app">x</div>', '<div id="user-content-app">x</div>');
  assertSafe('<a id="a" name="b"></a>', '<a id="user-content-a" rel="noreferrer"></a>');
  assertSafe('<div id="a b">x</div><div id="">y</div><div id=\'"onload="x\'>z</div>', '<div>x</div><div>y</div><div>z</div>');
  assertSafe('<img src="a.png" name="location" id="x">', '<img src="mdasset://localhost/docs/a.png?v=1" id="user-content-x">');
  assertSafe('<span name="location">x</span>', '<span>x</span>');
});

test('details, lists and other attributes', () => {
  assertSafe('<details open><summary>s</summary>x</details>', '<details class="html-details" open=""><summary>s</summary>x</details>');
  assertSafe('<details open="false" class="callout">x</details>', '<details class="html-details" open="">x</details>');
  assertSafe('<ol start="3"><li>a</ol>', '<ol start="3"><li>a</li></ol>');
  assertSafe('<ol start="x" reversed type="a"><li>a</ol>', '<ol><li>a</li></ol>');
  assertSafe('<abbr title="HyperText">HTML</abbr>', '<abbr title="HyperText">HTML</abbr>');
  assertSafe('<p align="center">x</p><p align="evil">y</p><p align="CENTER">z</p>', '<p align="center">x</p><p>y</p><p align="center">z</p>');
  assertSafe('<b title="nope" align="center">x</b>', '<b>x</b>');
});

// The corpus. Each one must come out as allowed tags and attributes only, with
// nothing that could run or load script.
const URL_VECTORS = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  ' javascript:alert(1)',
  '\tjavascript:alert(1)',
  '\n\r javascript:alert(1)',
  'java\tscript:alert(1)',
  'java\nscript:alert(1)',
  'java\rscript:alert(1)',
  'java script:alert(1)',
  'java&#x09;script:alert(1)',
  'java&#x0A;script:alert(1)',
  'java&#9;script:alert(1)',
  'java&Tab;script:alert(1)',
  'java&NewLine;script:alert(1)',
  '&#106;avascript:alert(1)',
  '&#x6A;avascript:alert(1)',
  '&#0000106avascript:alert(1)',
  'javascript&colon;alert(1)',
  'javascript&#58;alert(1)',
  'javascript&#x3A;alert(1)',
  'javascript\u0000:alert(1)',
  '\u0001javascript:alert(1)',
  '\u00a0javascript:alert(1)',
  '\u200bjavascript:alert(1)',
  'jav\u00adascript:alert(1)',
  'vbscript:msgbox(1)',
  'VBScript:msgbox(1)',
  'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
  'data:text/html,<script>alert(1)</script>',
  'DATA:text/html,x',
  'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+',
  'data:application/javascript,alert(1)',
  'data:image/png;base64,AAAA;javascript:alert(1)',
  'file:///etc/passwd',
  'blob:https://example.com/x',
  'ftp://example.com/x',
  'tel:123',
  'x-apple.systempreferences:',
  'custom-scheme:payload',
  'jar:https://example.com/x!/y',
  'view-source:https://example.com',
  'about:blank',
  '\\\\evil\\share',
  'javascript://%0aalert(1)',
  'javascript:/*--></title></style></textarea></script></xmp><svg/onload=\'+/"/+/onmouseover=1/+/[*/[]/+alert(1)//\'>'
];

test('every obfuscation of a script URL is dropped from href and src and srcset', () => {
  for (const url of URL_VECTORS) {
    for (const quote of ['"', "'"]) {
      const escaped = url.replaceAll(quote, quote === '"' ? '&quot;' : '&#39;');
      for (const html of [
        `<a href=${quote}${escaped}${quote}>x</a>`,
        `<img src=${quote}${escaped}${quote}>`,
        `<picture><source srcset=${quote}${escaped} 1x${quote}><img src="ok.png"></picture>`
      ]) {
        const out = filter(html);
        assert.deepEqual(inspectOutput(out), [], `${JSON.stringify(html)} -> ${out}`);
        assert.doesNotMatch(out, /(?:href|src|srcset)="\s*(?:javascript|vbscript|data:(?!image))/i, `${JSON.stringify(html)} -> ${out}`);
      }
    }
  }
});

test('invisible characters inside a URL are removed before it is checked and written', () => {
  assertSafe('<a href="\u0001https://example.com/a&#x9;b&#xA;c">x</a>', '<a href="https://example.com/abc" rel="noreferrer">x</a>');
  assertSafe('<a href="  https://example.com/  ">x</a>', '<a href="https://example.com/" rel="noreferrer">x</a>');
});

test('data: images are allowed for png, jpeg, gif and webp only', () => {
  for (const type of ['png', 'jpeg', 'jpg', 'gif', 'webp']) {
    const out = filter(`<img src="data:image/${type};base64,AAAA">`);
    assert.equal(out, `<img src="data:image/${type};base64,AAAA">`);
  }
  for (const type of ['svg+xml', 'x-icon', 'bmp', 'html', 'png-x']) {
    assert.equal(filter(`<img src="data:image/${type};base64,AAAA">`), '', type);
  }
  assert.equal(filter('<a href="data:image/png;base64,AAAA">x</a>'), '<a rel="noreferrer">x</a>');
});

const TAG_VECTORS = [
  '<script>alert(1)</script>',
  '<script src=//evil/x.js></script>',
  '<scr<script>ipt>alert(1)</scr</script>ipt>',
  '<<script>alert(1)//<</script>',
  '<script/x>alert(1)</script>',
  '<script\n>alert(1)</script\n>',
  '<ScRiPt>alert(1)</sCrIpT>',
  '<img src=x onerror=alert(1)>',
  '<img src="x" onerror="alert(1)">',
  "<img src='x' onerror='alert(1)'>",
  '<img src=x onerror=`alert(1)`>',
  '<img src=`x` onerror=alert(1)>',
  '<img/src/onerror=alert(1)>',
  '<img/src=x/onerror=alert(1)>',
  '<img src=x\nonerror\n=\nalert(1)>',
  '<img src=x onerror\t=\talert(1)>',
  '<img src=x onerror=alert(1) onerror=alert(2)>',
  '<img src=x ONERROR=alert(1)>',
  '<img src=x on\u0000error=alert(1)>',
  '<img """><script>alert(1)</script>">',
  '<img src="x" alt="><script>alert(1)</script>">',
  '<a href="x" onclick=alert(1)>x</a>',
  '<a/href="javascript:alert(1)">x</a>',
  '<a\nhref=\njavascript:alert(1)>x</a>',
  '<a href=javascript:alert(1)>x</a>',
  '<a href=`javascript:alert(1)`>x</a>',
  '<a onmouseover=alert(1)>x</a>',
  '<svg onload=alert(1)>',
  '<svg/onload=alert(1)>',
  '<svg><script>alert(1)</script></svg>',
  '<svg><foreignObject><iframe srcdoc="<script>alert(1)</script>"></iframe></foreignObject></svg>',
  '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
  '<svg><animate onbegin=alert(1) attributeName=x dur=1s>',
  '<svg><use href="data:image/svg+xml;base64,AAAA#x"></svg>',
  '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
  '<math href="javascript:alert(1)">x</math>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<iframe src="javascript:alert(1)"></iframe>',
  '<iframe src="https://evil/"></iframe>',
  '<frameset onload=alert(1)>',
  '<object data="javascript:alert(1)"></object>',
  '<object data="data:text/html;base64,AAAA"></object>',
  '<embed src="javascript:alert(1)">',
  '<embed src=x onload=alert(1)>',
  '<applet code=x></applet>',
  '<form action="javascript:alert(1)"><input type=submit></form>',
  '<form><button formaction="javascript:alert(1)">x</button></form>',
  '<input type=image src=x onerror=alert(1)>',
  '<input autofocus onfocus=alert(1)>',
  '<textarea autofocus onfocus=alert(1)></textarea>',
  '<select autofocus onfocus=alert(1)>',
  '<button onclick=alert(1)>x</button>',
  '<isindex action=javascript:alert(1)>',
  '<style>@import "javascript:alert(1)";</style>',
  '<style>@import url(//evil/x.css);</style>',
  '<style>body{background:url(//evil/x)}</style>',
  '<style/onload=alert(1)>',
  '<link rel=stylesheet href=//evil/x.css>',
  '<link rel="import" href="//evil/x.html">',
  '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
  '<meta charset="x">',
  '<base href="javascript:alert(1)//">',
  '<base target="_blank">',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
  '<template><script>alert(1)</script></template>',
  '<xmp><script>alert(1)</script></xmp>',
  '<xmp></xmp><img src=x onerror=alert(1)>',
  '<plaintext><script>alert(1)</script>',
  '<textarea><script>alert(1)</script></textarea>',
  '<title><script>alert(1)</script></title>',
  '<noembed><img src=x onerror=alert(1)></noembed>',
  '<noframes><img src=x onerror=alert(1)></noframes>',
  '<video src=x onerror=alert(1)><source onerror=alert(1)></video>',
  '<video><source src="javascript:alert(1)"></video>',
  '<audio src=x onerror=alert(1)>',
  '<source onerror=alert(1) src=x>',
  '<picture><source srcset="x" onerror=alert(1)></picture>',
  '<details open ontoggle=alert(1)>x</details>',
  '<details ontoggle=alert(1) open>x</details>',
  '<marquee onstart=alert(1)>x</marquee>',
  '<body onload=alert(1)>',
  '<html onmouseover=alert(1)>',
  '<head><script>alert(1)</script></head>',
  '<div style="background:url(javascript:alert(1))">x</div>',
  '<div style="position:fixed;top:0;left:0;width:100%;height:100%">overlay</div>',
  '<div class="callout" data-callout="note">fake</div>',
  '<div class="callout-body"><b>x</b></div>',
  '<span class="mermaid">x</span>',
  '<div id="app" name="location">x</div>',
  '<a name="location" id="document">x</a>',
  '<img name="body" id="documentElement" src=x>',
  '<form id="x"><input name="attributes"></form>',
  '<b target="_blank" rel="opener">x</b>',
  '<a href="https://evil/" target="_blank" rel="opener">x</a>',
  '<div data-x="1" aria-label="2" is="x-evil" slot="y" contenteditable>x</div>',
  '<custom-element onclick=alert(1)>x</custom-element>',
  '<x:script>alert(1)</x:script>',
  '<a:b onclick=alert(1)>x</a:b>',
  '<\u0000script>alert(1)</script>',
  '<scr\u0000ipt>alert(1)</script>',
  '< script>alert(1)</script>',
  '<script >alert(1)</script >',
  '</script><script>alert(1)</script>',
  '</ script><img src=x onerror=alert(1)>',
  '<!-- --><script>alert(1)</script><!-- -->',
  '<!--><script>alert(1)</script>-->',
  '<!--[if gte IE 4]><script>alert(1)</script><![endif]-->',
  '<![CDATA[<script>alert(1)</script>]]>',
  '<!--<img src="--><img src=x onerror=alert(1)//">',
  '<!-- <!-- --><img src=x onerror=alert(1)>-->',
  '<!x onerror=alert(1)><img src=x onerror=alert(1)>',
  '<?xml version="1.0"?><script>alert(1)</script>',
  '<a href="x"><a href="javascript:alert(1)">y</a></a>',
  '<table><tr><td><script>alert(1)</script></td></tr></table>',
  '<table onclick=alert(1)><caption onclick=alert(1)>x</caption></table>',
  '<td onclick=alert(1)>x</td>',
  '<p onclick=alert(1)>x</p>',
  '<h1 onclick=alert(1)>x</h1>',
  '<kbd onclick=alert(1)>x</kbd>',
  '<img src="x" onerror="alert(1)" onerror="alert(2)" src="y">',
  '<img src="a.png" width="1" onerror="alert(1)',
  '<img src="a.png" alt="unterminated',
  '<a href="javascript:alert(1)',
  '<<<<<<<script>',
  '<b <script>alert(1)</script>>x</b>',
  '<b>&lt;script&gt;alert(1)&lt;/script&gt;</b>',
  '&lt;script&gt;alert(1)&lt;/script&gt;',
  '&#60;script&#62;alert(1)&#60;/script&#62;',
  '<img src="&#x6a;avascript:alert(1)">',
  '<img src="x" alt="&quot; onerror=&quot;alert(1)">',
  '<img src="x" alt=&quot;&nbsp;onerror=alert(1)>',
  '<img src="x"onerror="alert(1)">',
  '<img src="x"/onerror="alert(1)">',
  '<img\u000bsrc=x\u000bonerror=alert(1)>',
  '<img\u000csrc=x\u000conerror=alert(1)>',
  '<img\u2028src=x\u2028onerror=alert(1)>'
];

test('the XSS and filter-evasion corpus never reaches the output', () => {
  for (const source of TAG_VECTORS) {
    const out = filter(source);
    const problems = inspectOutput(out);
    assert.deepEqual(problems, [], `${JSON.stringify(source)} -> ${out}`);
    assert.doesNotMatch(out, /<(?:script|iframe|style|svg|math|object|embed|form|input|link|meta|base|template|noscript|textarea|xmp|plaintext)/i, `${JSON.stringify(source)} -> ${out}`);
  }
});

test('the corpus is also safe when every vector is inside other markup and split in pieces', () => {
  for (const source of TAG_VECTORS) {
    for (const wrap of [(s) => `<details><summary>${s}</summary></details>`, (s) => `<table><tr><td>${s}</td></tr></table>`, (s) => `<b>${s}`, (s) => `<a href="x">${s}</a>`]) {
      const out = filter(wrap(source));
      assert.deepEqual(inspectOutput(out), [], `${JSON.stringify(wrap(source))} -> ${out}`);
    }
    // Scanned one character-ish chunk at a time (as separate tokens would be).
    const f = createHtmlFilter(options);
    let out = '';
    for (let i = 0; i < source.length; i += 7) out += f.scan(source.slice(i, i + 7));
    out += f.finish();
    assert.deepEqual(inspectOutput(out), [], `${JSON.stringify(source)} chunked -> ${out}`);
  }
});

test('long and deeply nested input is bounded', () => {
  const deep = filter('<div>'.repeat(5000) + 'x');
  assert.deepEqual(inspectOutput(deep), []);
  assert.ok((deep.match(/<div>/g) ?? []).length <= 200);
  assert.equal((deep.match(/<div>/g) ?? []).length, (deep.match(/<\/div>/g) ?? []).length);
  const started = Date.now();
  filter('<a '.repeat(20000));
  filter('<!--'.repeat(20000));
  filter('<img src="x" '.repeat(20000));
  assert.ok(Date.now() - started < 3000, 'no quadratic blow-up');
});
