import type { Translate } from '@/i18n/use-translate'
import type {
  SkillMarketplaceFinding,
  SkillMarketplaceProviderId,
  SkillMarketplaceSort
} from '#shared/skills/marketplace/skill-marketplace'

export function marketplaceProviderLabel(
  provider: SkillMarketplaceProviderId,
  t: Translate
): string {
  switch (provider) {
    case 'clawhub':
      return t('auto.components.skills.SkillMarketplace.providerClawhub', 'ClawHub')
    case 'skills-sh':
      return t('auto.components.skills.SkillMarketplace.providerSkillsSh', 'skills.sh')
    default:
      return t('auto.components.skills.SkillMarketplace.providerGithub', 'GitHub')
  }
}

export function marketplaceSortLabel(sort: SkillMarketplaceSort, t: Translate): string {
  switch (sort) {
    case 'stars':
      return t('auto.components.skills.SkillMarketplace.sortStars', 'Most stars')
    case 'installs':
      return t('auto.components.skills.SkillMarketplace.sortInstalls', 'Most installed')
    case 'updated':
      return t('auto.components.skills.SkillMarketplace.sortUpdated', 'Recently updated')
    default:
      return t('auto.components.skills.SkillMarketplace.sortDownloads', 'Most downloaded')
  }
}

export function marketplaceSeverityLabel(
  severity: SkillMarketplaceFinding['severity'],
  t: Translate
): string {
  switch (severity) {
    case 'critical':
      return t('auto.components.skills.SkillMarketplace.severityCritical', 'Critical')
    case 'warning':
      return t('auto.components.skills.SkillMarketplace.severityWarning', 'Warning')
    default:
      return t('auto.components.skills.SkillMarketplace.severityInfo', 'Info')
  }
}

export function formatMarketplaceCount(value: number | null, intlLocale?: string): string {
  if (value === null) {
    return ''
  }
  return new Intl.NumberFormat(intlLocale, {
    notation: 'compact',
    maximumFractionDigits: 1
  }).format(value)
}
