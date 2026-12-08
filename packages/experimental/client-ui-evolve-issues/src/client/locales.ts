/** Locale bundles for the issue worklist; zh owns the key set. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'evolve.issues'

/** Simplified Chinese copy; the key set every other dictionary must cover. */
export const zh = {
  'title': '待修复 issue（{count}）',
  'stats': '出现 {count} 次 · {sessions} 个会话 · 工作区 {workspace}',
  'cause': '原因：{cause}',
  'suggestion': '建议：{suggestion}',
  'regression': '复发',
  'ignore': '忽略',
  'fix': '修复',
  'loadFailed': '读取待修复 issue 失败',
  'retry': '重试',
  'actionFailed': '操作未完成，请重试',
  'fallbackPrefix': '（该 issue 属于工作区 {path}，请在该目录下修复）',
}

/** Locale keys the panel renders. */
export type EvolveIssuesLocaleKey = keyof typeof zh

/** English copy, checked against the zh keys. */
export const en = {
  'title': 'Open issues ({count})',
  'stats': '{count} occurrences · {sessions} session(s) · workspace {workspace}',
  'cause': 'Cause: {cause}',
  'suggestion': 'Suggested fix: {suggestion}',
  'regression': 'Regression',
  'ignore': 'Ignore',
  'fix': 'Fix',
  'loadFailed': 'Could not load the open issues',
  'retry': 'Retry',
  'actionFailed': 'The action did not complete; try again',
  'fallbackPrefix': '(This issue belongs to workspace {path}; fix it in that directory)',
} satisfies Record<EvolveIssuesLocaleKey, string>

/** Japanese copy, checked against the zh keys. */
export const ja = {
  'title': '未修正の issue（{count}）',
  'stats': '{count} 回発生 · {sessions} 件のセッション · ワークスペース {workspace}',
  'cause': '原因：{cause}',
  'suggestion': '修正案：{suggestion}',
  'regression': '再発',
  'ignore': '無視',
  'fix': '修正',
  'loadFailed': '未修正の issue を読み込めませんでした',
  'retry': '再試行',
  'actionFailed': '操作を完了できませんでした。もう一度お試しください',
  'fallbackPrefix': '（この issue はワークスペース {path} に属します。そのディレクトリで修正してください）',
} satisfies Record<EvolveIssuesLocaleKey, string>

/** Spanish copy, checked against the zh keys. */
export const es = {
  'title': 'Issues pendientes ({count})',
  'stats': '{count} apariciones · {sessions} sesión(es) · espacio de trabajo {workspace}',
  'cause': 'Causa: {cause}',
  'suggestion': 'Corrección sugerida: {suggestion}',
  'regression': 'Regresión',
  'ignore': 'Ignorar',
  'fix': 'Corregir',
  'loadFailed': 'No se pudieron cargar los issues pendientes',
  'retry': 'Reintentar',
  'actionFailed': 'La acción no se completó; inténtelo de nuevo',
  'fallbackPrefix': '(Este issue pertenece al espacio de trabajo {path}; corríjalo en ese directorio)',
} satisfies Record<EvolveIssuesLocaleKey, string>

/** French copy, checked against the zh keys. */
export const fr = {
  'title': 'Issues à corriger ({count})',
  'stats': '{count} occurrences · {sessions} session(s) · espace de travail {workspace}',
  'cause': 'Cause : {cause}',
  'suggestion': 'Correction suggérée : {suggestion}',
  'regression': 'Régression',
  'ignore': 'Ignorer',
  'fix': 'Corriger',
  'loadFailed': 'Impossible de charger les issues à corriger',
  'retry': 'Réessayer',
  'actionFailed': 'L’action n’a pas abouti ; réessayez',
  'fallbackPrefix': '(Cet issue appartient à l’espace de travail {path} ; corrigez-le dans ce répertoire)',
} satisfies Record<EvolveIssuesLocaleKey, string>

/** German copy, checked against the zh keys. */
export const de = {
  'title': 'Offene Issues ({count})',
  'stats': '{count} Vorkommen · {sessions} Sitzung(en) · Arbeitsbereich {workspace}',
  'cause': 'Ursache: {cause}',
  'suggestion': 'Vorgeschlagene Korrektur: {suggestion}',
  'regression': 'Regression',
  'ignore': 'Ignorieren',
  'fix': 'Beheben',
  'loadFailed': 'Die offenen Issues konnten nicht geladen werden',
  'retry': 'Erneut versuchen',
  'actionFailed': 'Die Aktion wurde nicht abgeschlossen; bitte erneut versuchen',
  'fallbackPrefix': '(Dieses Issue gehört zum Arbeitsbereich {path}; beheben Sie es in diesem Verzeichnis)',
} satisfies Record<EvolveIssuesLocaleKey, string>

/** Russian copy, checked against the zh keys. */
export const ru = {
  'title': 'Незакрытые issue ({count})',
  'stats': 'Вхождений: {count} · сеансов: {sessions} · рабочая область {workspace}',
  'cause': 'Причина: {cause}',
  'suggestion': 'Предлагаемое исправление: {suggestion}',
  'regression': 'Регрессия',
  'ignore': 'Игнорировать',
  'fix': 'Исправить',
  'loadFailed': 'Не удалось загрузить незакрытые issue',
  'retry': 'Повторить',
  'actionFailed': 'Действие не завершено; повторите попытку',
  'fallbackPrefix': '(Этот issue относится к рабочей области {path}; исправьте его в этом каталоге)',
} satisfies Record<EvolveIssuesLocaleKey, string>

/** Portuguese copy, checked against the zh keys. */
export const pt = {
  'title': 'Issues em aberto ({count})',
  'stats': '{count} ocorrências · {sessions} sessão(ões) · área de trabalho {workspace}',
  'cause': 'Causa: {cause}',
  'suggestion': 'Correção sugerida: {suggestion}',
  'regression': 'Regressão',
  'ignore': 'Ignorar',
  'fix': 'Corrigir',
  'loadFailed': 'Não foi possível carregar os issues em aberto',
  'retry': 'Tentar novamente',
  'actionFailed': 'A ação não foi concluída; tente novamente',
  'fallbackPrefix': '(Este issue pertence à área de trabalho {path}; corrija-o nesse diretório)',
} satisfies Record<EvolveIssuesLocaleKey, string>
