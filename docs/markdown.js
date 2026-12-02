function basename(path) {
  return path.split('/').at(-1).replace(/\.md$/i, '');
}

export { basename };

function hyperlink(text, href, wikilink, source, notes, select) {
  const base = 'https://notes.invalid/';
  let url;
  try {
    const from = base + source.split('/').map(encodeURIComponent).join('/');
    url = new URL(href, from);
  } catch {
    return document.createTextNode(text);
  }
  if (/^https?:\/\//i.test(href) && !wikilink) {
    const anchor = document.createElement('a');
    anchor.textContent = text;
    anchor.href = url.href;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    return anchor;
  }
  if (url.origin !== 'https://notes.invalid' || /^[a-z][a-z0-9+.-]*:/i.test(href)) {
    return document.createTextNode(text);
  }

  let target;
  try {
    target = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return document.createTextNode(text);
  }
  if (wikilink && !/\.md$/i.test(target)) target += '.md';
  const alternate = href.split('#')[0].replace(/^\//, '').replace(/\.md$/i, '') + '.md';
  let note = notes.get(target) ?? (wikilink ? notes.get(alternate) : null);
  if (wikilink && !note && !alternate.includes('/')) {
    const matches = [...notes.values()].filter(candidate => basename(candidate.path) === basename(alternate));
    if (matches.length === 1) note = matches[0];
  }
  if (!note) return document.createTextNode(text);

  const anchor = document.createElement('a');
  anchor.textContent = text;
  anchor.href = '#note';
  anchor.addEventListener('click', event => {
    event.preventDefault();
    select(note);
  });
  return anchor;
}

const codeMark = String.fromCharCode(96);
const inlinePattern = new RegExp(
  /\[\[([^\]\n]{1,256})\]\]|(!?)\[([^\]\n]{1,256})\]\(([^)\s]{1,512})\)|\*\*([^*\n]{1,512})\*\*|\*([^*\n]{1,512})\*/.source
    + '|' + codeMark + '([^' + codeMark + '\n]{1,1024})' + codeMark, 'g');

function inline(parent, text, source, notes, select) {
  let cursor = 0;
  for (const match of text.matchAll(inlinePattern)) {
    parent.append(text.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const [, wiki, image, label, href, bold, emphasis, code] = match;
    if (wiki) {
      const [target, alias] = wiki.split('|');
      parent.append(hyperlink(alias || target, target, true, source, notes, select));
    } else if (label && !image) {
      parent.append(hyperlink(label, href, false, source, notes, select));
    } else if (bold || emphasis || code) {
      const node = document.createElement(bold ? 'strong' : emphasis ? 'em' : 'code');
      node.textContent = bold ?? emphasis ?? code;
      parent.append(node);
    } else {
      parent.append(match[0]);
    }
  }
  parent.append(text.slice(cursor));
}

function tableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}

export function renderMarkdown(container, note, notes, select) {
  const fragment = document.createDocumentFragment();
  const lines = note.text.replace(/\r\n?/g, '\n').split('\n');
  let list;
  let code;
  let marker;
  let paragraph = [];
  const text = (node, value) => inline(node, value, note.path, notes, select);
  const block = (tag, value, parent = fragment) => {
    const element = document.createElement(tag);
    text(element, value);
    parent.append(element);
    return element;
  };
  function flushParagraph() {
    if (paragraph.length) block('p', paragraph.join('\n'));
    paragraph = [];
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*([~\x60]{3,})/);
    if (code) {
      if (fence?.[1][0] === marker[0] && fence[1].length >= marker.length
        && line.trim() === fence[1]) code = null;
      else code.append(line + '\n');
      continue;
    }
    if (fence && /^([~\x60])\1*$/.test(fence[1])) {
      flushParagraph();
      list = null;
      marker = fence[1];
      const pre = document.createElement('pre');
      code = document.createElement('code');
      pre.append(code);
      fragment.append(pre);
      continue;
    }
    const item = line.match(/^\s*([-+*]|\d+[.)])\s+(.+)/);
    if (item) {
      flushParagraph();
      const type = /^\d/.test(item[1]) ? 'OL' : 'UL';
      if (list?.tagName !== type) {
        list = document.createElement(type);
        fragment.append(list);
      }
      block('li', item[2], list);
      continue;
    }
    list = null;
    const heading = line.match(/^(#{1,6})\s+(.+)/);
    if (heading) {
      flushParagraph();
      block('h' + Math.min(heading[1].length + 2, 6), heading[2]);
    } else if (/^>\s?/.test(line)) {
      flushParagraph();
      block('blockquote', line.replace(/^>\s?/, ''));
    } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph();
      fragment.append(document.createElement('hr'));
    } else if (line.includes('|') && /^[\s|:\-]+$/.test(lines[i + 1] ?? '')
      && tableCells(lines[i + 1]).every(cell => /^:?-{3,}:?$/.test(cell))) {
      flushParagraph();
      const wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      const table = document.createElement('table');
      const row = table.createTHead().insertRow();
      for (const cell of tableCells(line)) block('th', cell, row);
      const body = table.createTBody();
      i += 2;
      while (i < lines.length && lines[i].includes('|')) {
        const row = body.insertRow();
        for (const cell of tableCells(lines[i])) block('td', cell, row);
        i++;
      }
      i--;
      wrap.append(table);
      fragment.append(wrap);
    } else if (line.trim()) {
      paragraph.push(line);
    } else {
      flushParagraph();
    }
  }
  flushParagraph();
  container.replaceChildren(fragment);
}
