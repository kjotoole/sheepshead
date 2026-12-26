import fs from 'node:fs';
import path from 'node:path';

const REPORT_DIR = path.resolve(process.cwd(), 'reports', 'wcag');
const WEB_REPORT_PATH = path.join(REPORT_DIR, 'web.json');
const SUMMARY_MD_PATH = path.join(REPORT_DIR, 'summary.md');

export default class WcagReporter {
  constructor() {
    this.audits = [];
  }

  onTestEnd(_test, result) {
    for (const att of result.attachments || []) {
      if (att.name.startsWith('wcag-') && att.body) {
        try {
          this.audits.push(JSON.parse(att.body.toString('utf8')));
        } catch {
          // Ignore malformed attachments
        }
      }
    }
  }

  onEnd(result) {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    const totalViolations = this.audits.reduce((sum, a) => sum + (a.violationCount || 0), 0);
    const webSummary = {
      timestamp: new Date().toISOString(),
      status: result.status,
      passed: result.status === 'passed' && totalViolations === 0,
      scopeCount: this.audits.length,
      totalViolations,
      audits: this.audits,
    };
    fs.writeFileSync(WEB_REPORT_PATH, JSON.stringify(webSummary, null, 2));

    const lines = [
      '### WCAG 2.2 AA Browser Audit (`@axe-core/playwright`)',
      '',
      '| Scope | Passes | Violations | Status |',
      '| --- | ---: | ---: | --- |',
      ...this.audits.map(
        (a) =>
          `| \`${a.scope}\` | ${a.passes} | ${a.violationCount} | ${a.violationCount === 0 ? 'PASS' : 'FAIL'} |`,
      ),
      '',
      `**Result**: ${webSummary.passed ? 'PASS' : 'FAIL'} (${this.audits.length} scopes, ${totalViolations} violation(s))`,
      '',
    ];
    fs.writeFileSync(SUMMARY_MD_PATH, lines.join('\n'));
  }
}
