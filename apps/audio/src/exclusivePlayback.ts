/** Keep reference previews and the result player mutually exclusive. */
export function pauseOtherAudio(active: HTMLMediaElement | null, root: Document = document) {
    root.querySelectorAll<HTMLMediaElement>('audio, video').forEach(media => {
        if (media !== active && !media.paused) media.pause();
    });
}

export function installExclusivePlayback(onPlay: (media: HTMLMediaElement) => void, root: Document = document) {
    const handlePlay = (event: Event) => {
        if (!(event.target instanceof HTMLMediaElement)) return;
        pauseOtherAudio(event.target, root);
        onPlay(event.target);
    };
    // Media play events do not bubble; capture also covers newly mounted players.
    root.addEventListener('play', handlePlay, true);
    return () => root.removeEventListener('play', handlePlay, true);
}

export function isPlaybackSpace(event: KeyboardEvent) {
    return (event.key === ' ' || event.code === 'Space') && !event.defaultPrevented
        && !event.isComposing && event.keyCode !== 229
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

export function installPlaybackShortcut(getPlayer: () => HTMLAudioElement | null, onError: (error: unknown) => void) {
    const handleKey = (event: KeyboardEvent) => {
        if (!isPlaybackSpace(event)) return;
        const player = getPlayer();
        const target = event.target;
        if (!player?.getAttribute('src') || document.querySelector('dialog[open], [aria-modal="true"]')) return;
        if (target instanceof Element) {
            if (target.closest('input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], audio, video, summary, a[href]')) return;
            const control = target.closest('button, [role="button"], [role="menuitem"], [role="tab"], [role="switch"], [role="slider"]');
            if (control && !control.hasAttribute('data-playback-trigger')) return;
        }
        event.preventDefault();
        if (event.repeat) return;
        if (player.paused) {
            void player.play().catch(error => {
                if (error?.name !== 'AbortError') onError(error);
            });
        } else {
            player.pause();
        }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
}
