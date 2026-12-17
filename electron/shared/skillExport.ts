/**
 * 根据 skill 元数据生成完整的 SKILL.md 文件内容
 */
export function generateSkillMd(skill: {
  name: string
  description?: string
  template: string
}): string {
  const slugName = toSkillSlug(skill.name)
  const lines = [
    '---',
    `name: ${slugName}`,
    `description: ${(skill.description || '').replace(/\n/g, ' ')}`,
    '---',
    '',
    skill.template,
  ]
  return lines.join('\n')
}

/**
 * 将 skill 名称转为合规的 slug (小写字母、数字、连字符)
 */
export function toSkillSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\u4e00-\u9fa5]+/g, (match) => {
      // 简单的中文到拼音映射，对于无法映射的保留原文
      return match
    })
    .replace(/[^a-z0-9\u4e00-\u9fa5-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    || name.replace(/\s+/g, '-').toLowerCase()
}

/**
 * 生成导出文件夹所需的文件列表
 */
export function generateExportFiles(skill: {
  name: string
  description?: string
  template: string
  examples?: string[]
  tags?: string[]
  category?: string
}): Array<{ filename: string; content: string }> {
  const files: Array<{ filename: string; content: string }> = []

  // 主文件 SKILL.md
  files.push({
    filename: 'SKILL.md',
    content: generateSkillMd(skill),
  })

  // 如果有示例，生成 examples.md
  if (skill.examples && skill.examples.length > 0) {
    const examplesContent = [
      `# ${skill.name} - Examples`,
      '',
      ...skill.examples.map((ex, i) => `${i + 1}. ${ex}`),
      '',
    ].join('\n')
    files.push({
      filename: 'examples.md',
      content: examplesContent,
    })
  }

  return files
}
