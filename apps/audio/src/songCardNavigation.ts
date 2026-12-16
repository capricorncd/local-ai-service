export function songCardId(key:string) {
    return 'song-card-' + key;
}

export function revealSongCard(key:string) {
    const card = document.getElementById(songCardId(key));
    if (!card) return false;
    card.focus({preventScroll:true});
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView({block:'center', inline:'nearest', behavior:reducedMotion?'instant':'smooth'});
    return true;
}
