const notes = require('../src/lib/highlights.json');
if (notes.version !== (process.argv[2] || require('../package.json').version)) {
  throw new Error('Update src/lib/highlights.json for this release');
}
for (const lang of ['zh', 'en']) {
  if (!notes[lang]?.length) throw new Error('Missing release notes: ' + lang);
  console.log(lang === 'zh' ? '## 更新内容\n' : "## What's new\n");
  for (const [title, description] of notes[lang]) {
    if (!title?.trim() || !description?.trim())
      throw new Error('Missing feature description');
    console.log('- **' + title + '** — ' + description);
  }
  console.log();
}
