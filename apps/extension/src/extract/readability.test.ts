import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from './domToMarkdown';
import { extractReadableContent } from './readability';

describe('domToMarkdown', () => {
  it('converts headings, inline styles, lists, quotes, code blocks, tables, and safe links/images', () => {
    const html = `
      <h1>Main Title</h1>
      <p>Intro with <strong>bold</strong>, <em>italic</em>, <del>old</del>, and <code>x = \`y\`</code>.</p>
      <h2>Section</h2>
      <blockquote><p>Quoted insight.</p></blockquote>
      <ul>
        <li>First item
          <ol>
            <li>Nested one</li>
            <li>Nested two</li>
          </ol>
        </li>
        <li>Second item with <a href="/docs/guide">relative link</a></li>
      </ul>
      <pre><code class="language-python">def hello():\n    return "hi"</code></pre>
      <table>
        <thead><tr><th>Model</th><th>Score</th></tr></thead>
        <tbody><tr><td>A | v1</td><td>94.2</td></tr></tbody>
      </table>
      <figure>
        <img src="/img/diagram.png" alt="Architecture" width="600" height="400" />
        <figcaption>Figure 1: Overview</figcaption>
      </figure>
    `;

    const md = htmlToMarkdown(html, 'https://blog.example.com/posts/demo');
    expect(md).toContain('# Main Title');
    expect(md).toContain('**bold**');
    expect(md).toContain('*italic*');
    expect(md).toContain('~~old~~');
    expect(md).toContain('`` x = `y` ``');
    expect(md).toContain('> Quoted insight.');
    expect(md).toContain('- First item');
    expect(md).toContain('  1. Nested one');
    expect(md).toContain('[relative link](https://blog.example.com/docs/guide)');
    expect(md).toContain('```python\ndef hello():\n    return "hi"\n```');
    expect(md).toContain('| Model | Score |');
    expect(md).toContain('| --- | --- |');
    expect(md).toContain('| A \\| v1 | 94.2 |');
    expect(md).toContain('![Architecture](https://blog.example.com/img/diagram.png)');
    expect(md).toContain('*Figure 1: Overview*');
  });

  it('strips scripts, styles, forms, tracking pixels, and javascript:/data: URLs', () => {
    const html = `
      <script>alert('xss')</script>
      <style>body { color: red; }</style>
      <p>Safe <a href="javascript:alert(1)">click me</a> and <a href="data:text/html,bad">data</a>.</p>
      <img src="data:image/png;base64,AAAA" alt="inline" />
      <img src="https://tracker.example.com/pixel.gif" width="1" height="1" alt="px" />
      <form><input value="secret" /><button>Submit</button></form>
    `;

    const md = htmlToMarkdown(html, 'https://example.com/');
    expect(md).not.toContain('alert');
    expect(md).not.toContain('color: red');
    expect(md).not.toContain('javascript:');
    expect(md).not.toContain('data:');
    expect(md).not.toContain('pixel.gif');
    expect(md).not.toContain('Submit');
    expect(md).toContain('Safe click me and data.');
  });
});

describe('readability wrapper', () => {
  it('extracts Readability Markdown & reading time without mutating the live DOM', () => {
    const bodyParagraph = Array(90)
      .fill('Distributed consensus algorithms guarantee safety across asynchronous network partitions.')
      .join(' ');
    const doc = new DOMParser().parseFromString(
      `<!DOCTYPE html>
      <html>
        <head><title>Consensus Deep Dive</title></head>
        <body>
          <header><nav><a href="/">Home</a><a href="/about">About</a></nav></header>
          <article>
            <h1>Consensus Deep Dive</h1>
            <p>${bodyParagraph}</p>
            <h2>Fault Tolerance</h2>
            <p>Quorum intersection ensures at most one value is chosen per round.</p>
          </article>
          <footer class="cookie-notice">Accept cookies</footer>
        </body>
      </html>`,
      'text/html'
    );

    const beforeHtml = doc.documentElement.outerHTML;
    const result = extractReadableContent(doc, 'https://systems.example.org/consensus');

    // Live DOM untouched
    expect(doc.documentElement.outerHTML).toBe(beforeHtml);
    expect(result.content).toContain('Distributed consensus algorithms');
    expect(result.contentMarkdown).toContain('## Fault Tolerance');
    expect(result.content).not.toContain('Accept cookies');
    expect(result.readingTimeMinutes).toBeGreaterThanOrEqual(2);
    expect(result.excerpt.length).toBeGreaterThan(20);
  });

  it('strips nav/footer chrome and handles minimal pages cleanly', () => {
    const doc = new DOMParser().parseFromString(
      `<!DOCTYPE html>
      <html>
        <body>
          <nav>Top Navigation</nav>
          <main><p>Short note body.</p></main>
          <footer>Copyright</footer>
        </body>
      </html>`,
      'text/html'
    );

    const result = extractReadableContent(doc, 'https://example.org/short');
    expect(result.content).toContain('Short note body.');
    expect(result.content).not.toContain('Top Navigation');
    expect(result.content).not.toContain('Copyright');
    expect(result.readingTimeMinutes).toBe(1);
  });

  it('falls back to pruned DOM when Readability returns null', () => {
    const doc = new DOMParser().parseFromString(
      `<!DOCTYPE html><html><body><aside>Sidebar</aside><main><span>Tiny</span></main></body></html>`,
      'text/html'
    );

    const result = extractReadableContent(doc, 'https://example.org/tiny');
    expect(result.content).toBe('Tiny');
    expect(result.content).not.toContain('Sidebar');
  });
});
