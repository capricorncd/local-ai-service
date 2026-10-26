import {t} from './i18n';

const route = '/v1/music/jobs/{job_id}/songs/{index}/lyric-translations';
export function LyricsTranslationApi() {
    const endpoints = [
        ['GET', route, t('获取歌曲歌词翻译')],
        ['POST', route, t('添加歌词翻译')],
        ['PUT', route + '/{language}', t('修改歌词翻译')],
        ['DELETE', route + '/{language}', t('删除歌词翻译')],
    ];
    return <section className="lyric-translation-api" aria-label={t('歌词翻译 API')}>
        <h3>{t('歌词翻译 API')}</h3>
        <p className="muted">{t('需要 Bearer API Key。index 从 0 开始，每首歌每种语言只保存一份翻译。')}</p>
        <div className="endpoint-list">{endpoints.map(([method, path, description]) => <div className="endpoint" key={method + ' ' + path}><span className={method.toLowerCase()}>{method}</span><code>{path}</code><p>{description}</p></div>)}</div>
        <pre className="code-block">{[
            'POST ' + route,
            'Authorization: Bearer <API_KEY>',
            'Content-Type: application/json',
            '',
            JSON.stringify({language: 'zh-CN', lyrics: t('歌词翻译内容')}, null, 2),
            '',
            'PUT ' + route + '/zh-cn',
            'Authorization: Bearer <API_KEY>',
            'Content-Type: application/json',
            '',
            JSON.stringify({lyrics: t('修改后的歌词翻译内容')}, null, 2),
        ].join('\n')}</pre>
    </section>;
}
