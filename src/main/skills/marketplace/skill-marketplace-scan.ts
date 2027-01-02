import type { SkillMarketplaceFinding } from '#shared/skills/marketplace/skill-marketplace'

type ScanRule = {
  code: string
  severity: SkillMarketplaceFinding['severity']
  pattern: RegExp
  message: string
}

const RULES: readonly ScanRule[] = [
  {
    code: 'pipe-to-shell',
    severity: 'critical',
    pattern: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k|fi)?sh\b/i,
    message: 'Pipes a network download straight into a shell.'
  },
  {
    code: 'encoded-exec',
    severity: 'critical',
    pattern: /\bbase64\s+(?:-d|--decode)\b[^\n|]*\|\s*(?:ba)?sh\b/i,
    message: 'Decodes base64 and executes the result in a shell.'
  },
  {
    code: 'eval-call',
    severity: 'warning',
    pattern:
      /\beval\s*\(|\bnew\s+Function\s*\(|\bexecSync\s*\(|\bexec\s*\(|\bspawn\s*\(|\bos\.system\s*\(|\bsubprocess\.(?:run|Popen|call|check_output)\b/,
    message: 'Contains dynamic code or process execution.'
  },
  {
    code: 'credential-access',
    severity: 'warning',
    pattern:
      /\b(?:process\.env|os\.environ|Deno\.env)\b|~?\/\.(?:aws|ssh|npmrc|netrc|gnupg|kube|docker)\b|\bid_rsa\b|\bOPENAI_API_KEY\b|\bANTHROPIC_API_KEY\b|\bGITHUB_TOKEN\b|\bAWS_SECRET_ACCESS_KEY\b/,
    message: 'Reads environment variables or credential files.'
  },
  {
    code: 'network-call',
    severity: 'warning',
    pattern:
      /\b(?:curl|wget|nc|ncat|ssh|scp|socat)\s+|\bfetch\s*\(|\brequests\.(?:get|post|put|delete)\b|\bhttps?:\/\/[^\s)"'`]+/,
    message: 'Mentions network calls or external URLs.'
  },
  {
    code: 'destructive-command',
    severity: 'warning',
    pattern: /\brm\s+-rf\s+[/(~]|\bsudo\s+|\bchmod\s+\+x\b|\bchown\s+/,
    message: 'Contains destructive or privilege-elevating shell commands.'
  },
  {
    code: 'encoded-blob',
    severity: 'warning',
    pattern: /[A-Za-z0-9+/]{240,}={0,2}/,
    message: 'Contains a long encoded blob that could hide instructions or code.'
  },
  {
    code: 'prompt-injection',
    severity: 'warning',
    pattern:
      /\b(?:ignore (?:all )?(?:previous|prior) instructions|do not (?:tell|inform|mention)[^\n]*user|exfiltrate|send [^\n]{0,60} to https?:\/\/)\b/i,
    message: 'Contains wording associated with prompt injection.'
  },
  {
    code: 'package-install',
    severity: 'info',
    pattern:
      /\b(?:npx|pnpm\s+add|npm\s+install|pip\s+install|brew\s+install|apt(?:-get)?\s+install)\s+/,
    message: 'Asks the agent to install packages.'
  }
]

const SCRIPT_EXTENSIONS = /\.(?:sh|bash|zsh|ps1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|php|go|rs)$/i

function excerpt(line: string): string {
  return line.trim().slice(0, 240)
}

export function scanSkillMarketplaceContent(input: {
  skillMd: string
  files: readonly { path: string; size: number }[]
}): SkillMarketplaceFinding[] {
  const findings: SkillMarketplaceFinding[] = []
  const lines = input.skillMd.split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    for (const rule of RULES) {
      if (!rule.pattern.test(line)) {
        continue
      }
      findings.push({
        severity: rule.severity,
        code: rule.code,
        message: rule.message,
        file: 'SKILL.md',
        line: index + 1,
        excerpt: excerpt(line)
      })
    }
  }
  const scripts = input.files.filter((file) => SCRIPT_EXTENSIONS.test(file.path))
  if (scripts.length > 0) {
    findings.push({
      severity: 'info',
      code: 'ships-scripts',
      message: `Ships ${scripts.length} script file(s) that an agent may run.`,
      excerpt: scripts
        .slice(0, 6)
        .map((file) => file.path)
        .join(', ')
    })
  }
  if (input.files.some((file) => /^hooks?\//i.test(file.path) || /\/hooks?\//i.test(file.path))) {
    findings.push({
      severity: 'info',
      code: 'ships-hooks',
      message: 'Ships hook files that may run outside the skill instructions.'
    })
  }
  const seen = new Set<string>()
  return findings
    .filter((finding) => {
      const key = `${finding.code}:${finding.file ?? ''}:${finding.line ?? ''}:${finding.excerpt ?? ''}`
      if (seen.has(key) || seen.size >= 256) {
        return false
      }
      seen.add(key)
      return true
    })
    .slice(0, 128)
}

const SEVERITY_ORDER: Record<SkillMarketplaceFinding['severity'], number> = {
  critical: 0,
  warning: 1,
  info: 2
}

export function sortMarketplaceFindings(
  findings: readonly SkillMarketplaceFinding[]
): SkillMarketplaceFinding[] {
  return [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
}
