/** User-visible save feedback owned by the mobile file action plugin. */
export const dictionaries = {
  zh: { download: '下载', saveAs: '另存为…', saved: '已保存', failed: '无法保存文件，请重试' },
  en: { download: 'Download', saveAs: 'Save as…', saved: 'Saved', failed: 'Could not save the file. Try again.' },
  ja: { download: 'ダウンロード', saveAs: '名前を付けて保存…', saved: '保存しました', failed: '保存できません。再試行してください。' },
  es: { download: 'Descargar', saveAs: 'Guardar como…', saved: 'Guardado', failed: 'No se pudo guardar. Inténtelo de nuevo.' },
  fr: { download: 'Télécharger', saveAs: 'Enregistrer sous…', saved: 'Enregistré', failed: 'Impossible d’enregistrer. Réessayez.' },
  de: { download: 'Herunterladen', saveAs: 'Speichern unter…', saved: 'Gespeichert', failed: 'Speichern fehlgeschlagen. Versuchen Sie es erneut.' },
  ru: { download: 'Скачать', saveAs: 'Сохранить как…', saved: 'Сохранено', failed: 'Не удалось сохранить. Повторите попытку.' },
  pt: { download: 'Baixar', saveAs: 'Salvar como…', saved: 'Salvo', failed: 'Não foi possível salvar. Tente novamente.' },
} as const
export type MobileFileActionKey = keyof typeof dictionaries.en
