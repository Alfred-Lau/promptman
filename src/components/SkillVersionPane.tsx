'use client'

import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { agentSkillAPI } from '@/lib/seekdb/api'
import type { AgentSkillVersion } from '@/lib/seekdb/types'

interface SkillVersionPaneProps {
  skillId: string
  onSelectVersion: (versionId: string) => void
  onCreateVersion: () => void
}

export default function SkillVersionPane({
  skillId,
  onSelectVersion,
  onCreateVersion,
}: SkillVersionPaneProps) {
  const [versions, setVersions] = useState<AgentSkillVersion[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    agentSkillAPI
      .getVersions(skillId)
      .then((rows) => {
        if (!cancelled) setVersions(rows)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '加载版本失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [skillId])

  if (loading) {
    return <div className="skill-version-pane">Loading...</div>
  }

  if (error) {
    return <div className="skill-version-pane error">{error}</div>
  }

  return (
    <div className="skill-version-pane">
      <div className="skill-version-head">
        <button type="button" className="skill-version-new" onClick={onCreateVersion}>
          <Plus size={14} />
          <span>新建版本</span>
        </button>
      </div>
      <div className="skill-version-list">
        {versions.map((version) => (
          <button
            key={version.id}
            type="button"
            className="skill-version-row"
            onClick={() => onSelectVersion(version.id)}
          >
            <span className="skill-version-name">{version.name}</span>
            <span className="skill-version-meta">
              v{version.version}
              {version.isCurrentVersion ? ' · Current' : ''}
            </span>
          </button>
        ))}
      </div>
      <style jsx>{`
        .skill-version-pane {
          padding: 1.25rem 1.5rem 2rem;
        }
        .skill-version-pane.error {
          color: var(--danger-color, #ef4444);
        }
        .skill-version-head {
          display: flex;
          justify-content: flex-end;
          margin-bottom: 12px;
        }
        .skill-version-new {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          height: 32px;
          padding: 0 12px;
          border: none;
          border-radius: 8px;
          background: var(--accent-color);
          color: #fff;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
        }
        .skill-version-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .skill-version-row {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 4px;
          width: 100%;
          padding: 12px 14px;
          border-radius: 10px;
          border: 1px solid var(--border-color);
          background: transparent;
          color: var(--text-primary);
          text-align: left;
          cursor: pointer;
        }
        .skill-version-row:hover {
          border-color: var(--accent-color);
        }
        .skill-version-name {
          font-size: 14px;
          font-weight: 600;
        }
        .skill-version-meta {
          font-size: 12px;
          color: var(--text-tertiary);
        }
      `}</style>
    </div>
  )
}
