import { useMemo, useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useFoldersOnOffer } from '@/store/workspaces/catalog/folders-on-offer'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { useTranslate } from '@/i18n/use-translate'
import { notifyInstalledAgentSkillsChanged } from '@/hooks/skills/discovery/installed-agent-skill-discovery'
import type {
  SkillMarketplaceEntry,
  SkillMarketplaceEntryRef,
  SkillMarketplaceInstallOperation
} from '#shared/skills/marketplace/skill-marketplace'
import type { SkillInstallDestination } from '#shared/skills/installation/skill-install-contract'
import {
  searchSkillInstallWorkspaceChoices,
  skillInstallWorkspaceChoices,
  type SkillInstallWorkspaceChoice
} from '../installation/skill-install-workspace-choices'
import { marketplaceProviderLabel } from './skill-marketplace-copy'

function entryRef(entry: SkillMarketplaceEntry): SkillMarketplaceEntryRef {
  return {
    provider: entry.provider,
    id: entry.id,
    owner: entry.owner,
    name: entry.name,
    skillPath: entry.skillPath,
    latestVersion: entry.latestVersion
  }
}

function choiceDestination(choice: SkillInstallWorkspaceChoice): SkillInstallDestination {
  return choice.kind === 'worktree'
    ? { scope: 'workspace', worktreeId: choice.id }
    : { scope: 'workspace', folderWorkspaceId: choice.id }
}

type TargetResult = {
  label: string
  status: 'ok' | 'failed'
  message?: string
}

export function SkillMarketplaceInstallDialog({
  entry,
  onClose,
  onInstalled
}: {
  entry: SkillMarketplaceEntry | null
  onClose: () => void
  onInstalled: (entry: SkillMarketplaceEntry) => void
}): React.JSX.Element {
  const t = useTranslate()
  const repos = useAppStoreKey('repos')
  const worktreesByRepo = useAppStore((state) => selectWorktreesByRepo(state))
  const folderWorkspaces = useFoldersOnOffer()
  const [scope, setScope] = useState<'global' | 'workspaces'>('global')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<TargetResult[] | null>(null)
  const choices = useMemo(
    () =>
      skillInstallWorkspaceChoices({
        environmentId: 'local',
        folderWorkspaces,
        repos,
        worktreesByRepo
      }),
    [folderWorkspaces, repos, worktreesByRepo]
  )
  const filteredChoices = useMemo(
    () => searchSkillInstallWorkspaceChoices(choices, query),
    [choices, query]
  )

  const toggle = (id: string): void => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const destinations = (): { label: string; destination: SkillInstallDestination }[] => {
    if (scope === 'global') {
      return [
        {
          label: t(
            'auto.components.skills.SkillMarketplace.global',
            'Global — all detected agents'
          ),
          destination: { scope: 'global' }
        }
      ]
    }
    return choices
      .filter((choice) => selected.has(`${choice.kind}:${choice.id}`))
      .map((choice) => ({ label: choice.label, destination: choiceDestination(choice) }))
  }

  const install = async (): Promise<void> => {
    if (!entry) {
      return
    }
    const targets = destinations()
    if (targets.length === 0) {
      setError(t('auto.components.skills.SkillMarketplace.chooseWorkspace', 'Choose a workspace.'))
      return
    }
    setBusy(true)
    setError(null)
    setResults(null)
    const outcomes: TargetResult[] = []
    for (const target of targets) {
      try {
        const operation: SkillMarketplaceInstallOperation =
          await window.api.skills.marketplaceInstall({
            ref: entryRef(entry),
            destination: target.destination
          })
        if (operation.status === 'ok') {
          outcomes.push({ label: target.label, status: 'ok', message: operation.value.name })
        } else {
          outcomes.push({ label: target.label, status: 'failed', message: operation.message })
        }
      } catch (cause) {
        outcomes.push({
          label: target.label,
          status: 'failed',
          message: cause instanceof Error ? cause.message : String(cause)
        })
      }
    }
    setResults(outcomes)
    if (outcomes.some((outcome) => outcome.status === 'ok')) {
      notifyInstalledAgentSkillsChanged()
      onInstalled(entry)
    }
    setBusy(false)
  }

  return (
    <Dialog open={entry !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.skills.SkillMarketplace.installTitle', 'Install skill')}
          </DialogTitle>
          <DialogDescription>
            {entry ? `${entry.displayName} · ${marketplaceProviderLabel(entry.provider, t)}` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="marketplace-install-destination">
              {t('auto.components.skills.SkillMarketplace.destination', 'Destination')}
            </Label>
            <Select
              value={scope}
              disabled={busy}
              onValueChange={(value) => setScope(value as 'global' | 'workspaces')}
            >
              <SelectTrigger id="marketplace-install-destination" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="global">
                  {t(
                    'auto.components.skills.SkillMarketplace.global',
                    'Global — all detected agents'
                  )}
                </SelectItem>
                <SelectItem value="workspaces">
                  {t('auto.components.skills.SkillMarketplace.workspaces', 'Workspaces')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          {scope === 'workspaces' ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label>
                  {t('auto.components.skills.SkillMarketplace.workspacesLabel', 'Workspaces')}
                </Label>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy || filteredChoices.length === 0}
                    onClick={() =>
                      setSelected((previous) => {
                        const next = new Set(previous)
                        for (const choice of filteredChoices) {
                          next.add(`${choice.kind}:${choice.id}`)
                        }
                        return next
                      })
                    }
                  >
                    {t('auto.components.skills.SkillMarketplace.selectAll', 'Select all')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy || selected.size === 0}
                    onClick={() => setSelected(new Set())}
                  >
                    {t('auto.components.skills.SkillMarketplace.clear', 'Clear')}
                  </Button>
                </div>
              </div>
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                disabled={busy}
                placeholder={t(
                  'auto.components.skills.SkillMarketplace.searchWorkspaces',
                  'Search workspaces…'
                )}
                aria-label={t(
                  'auto.components.skills.SkillMarketplace.searchWorkspaces',
                  'Search workspaces…'
                )}
              />
              <div className="scrollbar-sleek max-h-56 overflow-y-auto rounded-md border border-border">
                {filteredChoices.length === 0 ? (
                  <p className="p-3 text-xs text-muted-foreground">
                    {t(
                      'auto.components.skills.SkillMarketplace.noWorkspaces',
                      'No workspaces found.'
                    )}
                  </p>
                ) : (
                  filteredChoices.map((choice) => {
                    const key = `${choice.kind}:${choice.id}`
                    const checked = selected.has(key)
                    const kindLabel =
                      choice.kind === 'worktree'
                        ? t(
                            'auto.components.skills.SkillInstallTargetFields.d628c416a2',
                            'Git worktree'
                          )
                        : t('auto.components.skills.SkillInstallTargetFields.7a366323e7', 'Folder')
                    return (
                      <label
                        key={key}
                        className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-accent/50"
                      >
                        <Checkbox
                          checked={checked}
                          disabled={busy}
                          onCheckedChange={() => toggle(key)}
                        />
                        <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{kindLabel}</span>
                      </label>
                    )
                  })
                )}
              </div>
            </div>
          ) : null}
          {results ? (
            <ul className="space-y-1 text-xs" role="status">
              {results.map((result, index) => (
                <li
                  key={`${result.label}-${index}`}
                  className={result.status === 'ok' ? 'text-foreground' : 'text-destructive'}
                >
                  {result.status === 'ok'
                    ? t(
                        'auto.components.skills.SkillMarketplace.installedStatusIn',
                        'Installed {{name}} in {{target}}.',
                        { name: result.message ?? '', target: result.label }
                      )
                    : t(
                        'auto.components.skills.SkillMarketplace.installFailedIn',
                        '{{target}}: {{message}}',
                        { target: result.label, message: result.message ?? '' }
                      )}
                </li>
              ))}
            </ul>
          ) : null}
          {error ? (
            <p className="text-xs text-destructive wrap-anywhere" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            {t('auto.components.skills.SkillMarketplace.close', 'Close')}
          </Button>
          <Button
            type="button"
            disabled={busy || (scope === 'workspaces' && selected.size === 0)}
            onClick={() => void install()}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            {busy
              ? t('auto.components.skills.SkillMarketplace.installing', 'Installing…')
              : t('auto.components.skills.SkillMarketplace.install', 'Install…')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
