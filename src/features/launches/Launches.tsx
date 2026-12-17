import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PageHeader, SegmentedTabs } from '../../shared/components/ui'
import type { SegmentedTab } from '../../shared/components/ui'
import { useCan } from '../../shared/lib/permissions'
import { loadIdeas, loadPipeline, loadSettings, loadStaff } from './api'
import type { PipelineData } from './api'
import { IdeasTab } from './IdeasTab'
import { PipelineTab } from './PipelineTab'
import { TemplatesTab } from './TemplatesTab'
import type { Idea, Settings, StaffLite } from './types'

type TabId = 'pipeline' | 'ideas' | 'templates'

export default function LaunchesPage() {
  const { can } = useCan()
  const canManage = can('manage_launches')
  const [params, setParams] = useSearchParams()

  const tabs: SegmentedTab<TabId>[] = [
    { id: 'pipeline', label: 'Pipeline' },
    { id: 'ideas', label: 'Ideas' },
    ...(canManage ? [{ id: 'templates' as const, label: 'Templates' }] : []),
  ]
  const asked = params.get('tab') as TabId | null
  const tab: TabId = asked && tabs.some(t => t.id === asked) ? asked : 'pipeline'

  const [pipeline, setPipeline] = useState<PipelineData | null>(null)
  const [ideas, setIdeas] = useState<Idea[] | null>(null)
  const [staff, setStaff] = useState<StaffLite[]>([])
  const [settings, setSettings] = useState<Settings>({ concept_approver_id: null, testing_approver_id: null })
  const [failed, setFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const reload = useCallback(() => setReloadKey(k => k + 1), [])

  useEffect(() => {
    let live = true
    void (async () => {
      const [p, i, s, st] = await Promise.all([loadPipeline(), loadIdeas(), loadStaff(), loadSettings()])
      if (!live) return
      setFailed(!p || !i)
      if (p) setPipeline(p)
      if (i) setIdeas(i)
      if (s) setStaff(s)
      if (st) setSettings(st)
    })()
    return () => { live = false }
  }, [reloadKey])

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto">
      <PageHeader title="Product Launch" subtitle="A new product every six weeks, from idea to review" />

      <div className="mb-5 max-w-md">
        <SegmentedTabs
          tabs={tabs} value={tab} label="Product Launch sections"
          onChange={id => setParams(id === 'pipeline' ? {} : { tab: id }, { replace: true })}
        />
      </div>

      {failed && (
        <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-3">
          Couldn't load the launches. Check your connection and reload.
        </p>
      )}
      {!failed && (!pipeline || !ideas) && <p className="text-sm text-brown-faint">Loading…</p>}

      {pipeline && ideas && tab === 'pipeline' && (
        <PipelineTab data={pipeline} ideas={ideas} staff={staff} settings={settings} canManage={canManage} onChanged={reload} />
      )}
      {pipeline && ideas && tab === 'ideas' && (
        <IdeasTab ideas={ideas} launches={pipeline.launches} canManage={canManage} onChanged={reload} />
      )}
      {tab === 'templates' && canManage && (
        <TemplatesTab staff={staff} settings={settings} onSettingsChanged={reload} />
      )}
    </div>
  )
}
