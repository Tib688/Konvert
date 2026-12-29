// Succès du Hall of Fame et garde-robe de Konverto
(() => {
  const RARITY = {
    basic: { name: 'Basique', xp: 10 },
    rare: { name: 'Rare', xp: 25 },
    epic: { name: 'Épique', xp: 50 },
    mythic: { name: 'Mythique', xp: 100 },
  };
  const SLOTS = [
    { id: 'head', name: 'Tête' },
    { id: 'face', name: 'Visage' },
    { id: 'neck', name: 'Cou' },
    { id: 'outfit', name: 'Tenue' },
    { id: 'back', name: 'Dos' },
    { id: 'ears', name: 'Oreilles' },
    { id: 'fx', name: 'Effet' },
  ];
  // Habits : chacun se gagne avec un succès (ou à une période de l'année)
  const ITEMS = {
    cap: { name: 'Casquette', slot: 'head', rarity: 'basic', file: true, noAntenna: true },
    bowtie: { name: 'Nœud papillon', slot: 'neck', rarity: 'basic' },
    glasses: { name: 'Lunettes rondes', slot: 'face', rarity: 'basic' },
    beret: { name: 'Béret', slot: 'head', rarity: 'basic', file: true, noAntenna: true },
    scarf: { name: 'Écharpe', slot: 'neck', rarity: 'basic', file: true, skinned: true },
    headband: { name: 'Bandeau de sport', slot: 'head', rarity: 'basic' },
    party: { name: 'Chapeau de fête', slot: 'head', rarity: 'rare' },
    sunglasses: { name: 'Lunettes de soleil', slot: 'face', rarity: 'rare' },
    flowers: { name: 'Couronne de fleurs', slot: 'head', rarity: 'rare' },
    dj: { name: 'Casque de DJ', slot: 'ears', rarity: 'rare' },
    sparkles: { name: 'Paillettes', slot: 'fx', rarity: 'rare' },
    hearts: { name: 'Lunettes cœur', slot: 'face', rarity: 'rare' },
    headbow: { name: 'Nœud rose', slot: 'head', rarity: 'rare' },
    santa: { name: 'Bonnet de Noël', slot: 'head', rarity: 'rare', season: 11 },
    witch: { name: 'Chapeau de sorcière', slot: 'head', rarity: 'rare', season: 9 },
    wizard: { name: 'Chapeau de magicien', slot: 'head', rarity: 'epic' },
    cape: { name: 'Cape de héros', slot: 'back', rarity: 'epic', file: true, skinned: true, without: ['neck'] },
    nightcap: { name: 'Bonnet de nuit', slot: 'head', rarity: 'epic' },
    halo: { name: 'Auréole', slot: 'fx', rarity: 'epic' },
    wings: { name: 'Ailes d’ange', slot: 'back', rarity: 'epic', file: true },
    crown: { name: 'Couronne', slot: 'head', rarity: 'mythic', file: true, noAntenna: true },
    aura: { name: 'Aura arc-en-ciel', slot: 'fx', rarity: 'mythic' },
    goldwings: { name: 'Ailes dorées', slot: 'back', rarity: 'mythic' },
    // Habits des défis de la semaine
    tophat: { name: 'Haut-de-forme', slot: 'head', rarity: 'epic', weekly: true },
    propeller: { name: 'Casquette à hélice', slot: 'head', rarity: 'epic', weekly: true },
    monocle: { name: 'Monocle', slot: 'face', rarity: 'epic', weekly: true },
    medal: { name: 'Médaille d’or', slot: 'neck', rarity: 'epic', weekly: true, file: true, skinned: true },
    bandana: { name: 'Bandana', slot: 'neck', rarity: 'epic', weekly: true },
    snow: { name: 'Flocons', slot: 'fx', rarity: 'epic', weekly: true },
    // La série de jours d'affilée
    embers: { name: 'Braises', slot: 'fx', rarity: 'rare', streak: 3 },
    firecrown: { name: 'Couronne de feu', slot: 'head', rarity: 'epic', streak: 7 },
    firewings: { name: 'Ailes de feu', slot: 'back', rarity: 'mythic', streak: 30 },
    // Les événements de l'année (EVENTS) : à gagner seulement pendant quelques jours
    fireworks: { name: 'Feux d’artifice', slot: 'fx', rarity: 'epic', event: 'newyear' },
    loveballs: { name: 'Cœurs volants', slot: 'fx', rarity: 'epic', event: 'valentine' },
    bunny: { name: 'Oreilles de lapin', slot: 'head', rarity: 'epic', event: 'spring' },
    strawhat: { name: 'Chapeau de paille', slot: 'head', rarity: 'epic', event: 'summer' },
    bats: { name: 'Chauves-souris', slot: 'fx', rarity: 'epic', event: 'halloween' },
    lights: { name: 'Guirlande lumineuse', slot: 'neck', rarity: 'epic', event: 'christmas' },
    // Modèles faits dans Blender (konverto/outfits)
    samurai: { name: 'Casque samouraï', slot: 'head', rarity: 'mythic', file: true, noAntenna: true },
    tricorn: { name: 'Tricorne', slot: 'head', rarity: 'epic', file: true, noAntenna: true },
    cowboy: { name: 'Cowboy', slot: 'head', rarity: 'rare', file: true, noAntenna: true },
    chef: { name: 'Toque de chef', slot: 'head', rarity: 'rare', file: true, noAntenna: true },
    viking: { name: 'Viking', slot: 'head', rarity: 'epic', file: true, noAntenna: true },
    graduate: { name: 'Diplômé', slot: 'head', rarity: 'rare', file: true, noAntenna: true },
    bucket: { name: 'Bob', slot: 'head', rarity: 'basic', file: true, noAntenna: true },
    beanie: { name: 'Bonnet', slot: 'head', rarity: 'basic', file: true, noAntenna: true },
    spacehelmet: { name: 'Casque spatial', slot: 'head', rarity: 'mythic', file: true, noAntenna: true, without: ['ears', 'neck'] },
    laurel: { name: 'Lauriers', slot: 'head', rarity: 'epic', file: true },
    pharaoh: { name: 'Pharaon', slot: 'head', rarity: 'mythic', file: true, skinned: true, noAntenna: true, noEars: true, without: ['ears', 'neck'] },
    skigoggles: { name: 'Masque de ski', slot: 'face', rarity: 'rare', file: true },
    glasses3d: { name: 'Lunettes 3D', slot: 'face', rarity: 'basic', file: true },
    eyepatch: { name: 'Cache-œil', slot: 'face', rarity: 'rare', file: true },
    vr: { name: 'Casque VR', slot: 'face', rarity: 'epic', file: true },
    starglasses: { name: 'Lunettes étoiles', slot: 'face', rarity: 'rare', file: true },
    pixelglasses: { name: 'Lunettes pixel', slot: 'face', rarity: 'epic', file: true },
    snorkel: { name: 'Masque de plongée', slot: 'face', rarity: 'rare', file: true, without: ['ears'] },
    mustache: { name: 'Moustache', slot: 'face', rarity: 'basic', file: true },
    heromask: { name: 'Masque de héros', slot: 'face', rarity: 'rare', file: true },
    chain: { name: 'Chaîne en or', slot: 'neck', rarity: 'epic', file: true, skinned: true },
    tie: { name: 'Cravate', slot: 'neck', rarity: 'basic', file: true, skinned: true },
    lei: { name: 'Collier de fleurs', slot: 'neck', rarity: 'rare', file: true, skinned: true },
    jetpack: { name: 'Jetpack', slot: 'back', rarity: 'mythic', file: true, skinned: true },
    backpack: { name: 'Sac à dos', slot: 'back', rarity: 'basic', file: true, skinned: true },
    katana: { name: 'Katana', slot: 'back', rarity: 'epic', file: true, skinned: true },
    guitar: { name: 'Guitare', slot: 'back', rarity: 'epic', file: true, skinned: true },
    shield: { name: 'Bouclier', slot: 'back', rarity: 'epic', file: true, skinned: true },
    skateboard: { name: 'Skate', slot: 'back', rarity: 'rare', file: true, skinned: true },
    dragonwings: { name: 'Ailes de dragon', slot: 'back', rarity: 'mythic', file: true },
    butterfly: { name: 'Ailes de papillon', slot: 'back', rarity: 'epic', file: true },
    mechwings: { name: 'Ailes mécaniques', slot: 'back', rarity: 'mythic', file: true },
    balloon: { name: 'Ballon', slot: 'back', rarity: 'basic', file: true },
    donut: { name: 'Bouée donut', slot: 'outfit', rarity: 'rare', file: true, skinned: true },
    sombrero: { name: 'Sombrero', slot: 'head', rarity: 'rare', file: true, noAntenna: true },
    hardhat: { name: 'Casque de chantier', slot: 'head', rarity: 'basic', file: true, noAntenna: true },
    fedora: { name: 'Fedora', slot: 'head', rarity: 'rare', file: true, noAntenna: true },
    mushroom: { name: 'Champignon', slot: 'head', rarity: 'epic', file: true, noAntenna: true },
    roman: { name: 'Casque romain', slot: 'head', rarity: 'epic', file: true, noAntenna: true },
    catears: { name: 'Oreilles de chat', slot: 'head', rarity: 'basic', file: true },
    antlers: { name: 'Bois de cerf', slot: 'head', rarity: 'rare', file: true },
    pumpkin: { name: 'Citrouille', slot: 'head', rarity: 'rare', file: true, noAntenna: true },
    icecrown: { name: 'Couronne de glace', slot: 'head', rarity: 'mythic', file: true },
    duck: { name: 'Canard', slot: 'head', rarity: 'epic', file: true, noAntenna: true },
    frog: { name: 'Grenouille', slot: 'head', rarity: 'rare', file: true, noAntenna: true },
    hoodie: { name: 'Sweat à capuche', slot: 'outfit', rarity: 'basic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    tuxedo: { name: 'Smoking', slot: 'outfit', rarity: 'epic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    kimono: { name: 'Kimono', slot: 'outfit', rarity: 'epic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    armor: { name: 'Armure', slot: 'outfit', rarity: 'mythic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    puffer: { name: 'Doudoune', slot: 'outfit', rarity: 'rare', file: true, skinned: true, noLogo: true, without: ['neck'] },
    jersey: { name: 'Maillot', slot: 'outfit', rarity: 'basic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    xmas: { name: 'Pull de Noël', slot: 'outfit', rarity: 'rare', file: true, skinned: true, noLogo: true, without: ['neck'] },
    aviator: { name: 'Blouson aviateur', slot: 'outfit', rarity: 'epic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    sailor: { name: 'Marinière', slot: 'outfit', rarity: 'basic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    raincoat: { name: 'Ciré jaune', slot: 'outfit', rarity: 'basic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    hawaii: { name: 'Chemise hawaïenne', slot: 'outfit', rarity: 'rare', file: true, skinned: true, noLogo: true, without: ['neck'] },
    varsity: { name: 'Teddy', slot: 'outfit', rarity: 'rare', file: true, skinned: true, noLogo: true, without: ['neck'] },
    labcoat: { name: 'Blouse de labo', slot: 'outfit', rarity: 'basic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    poncho: { name: 'Poncho', slot: 'outfit', rarity: 'rare', file: true, skinned: true, noLogo: true, without: ['neck'] },
    overalls: { name: 'Salopette', slot: 'outfit', rarity: 'basic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    ninja: { name: 'Ninja', slot: 'outfit', rarity: 'epic', file: true, skinned: true, noLogo: true, without: ['neck', 'head'] },
    spacesuit: { name: 'Combinaison spatiale', slot: 'outfit', rarity: 'mythic', file: true, skinned: true, noLogo: true, without: ['neck'] },
    pajamas: { name: 'Pyjama étoilé', slot: 'outfit', rarity: 'rare', file: true, skinned: true, noLogo: true, without: ['neck'] },
    toga: { name: 'Toge', slot: 'outfit', rarity: 'epic', file: true, skinned: true, noLogo: true, without: ['neck'] },
  };
  // Skins : tout le corps change de matière. Ceux d'admin et d'owner dépendent du rôle du compte.
  const SKINS = {
    bee: { name: 'Abeille', rarity: 'basic' },
    camo: { name: 'Camouflage', rarity: 'basic' },
    cow: { name: 'Vache', rarity: 'basic' },
    watermelon: { name: 'Pastèque', rarity: 'basic' },
    wood: { name: 'Bois', rarity: 'basic' },
    candy: { name: 'Bonbon', rarity: 'rare' },
    comic: { name: 'Bande dessinée', rarity: 'rare' },
    frost: { name: 'Givre', rarity: 'rare' },
    leopard: { name: 'Léopard', rarity: 'rare' },
    ocean: { name: 'Océan', rarity: 'rare' },
    paint: { name: 'Peinture', rarity: 'rare' },
    tiger: { name: 'Tigre', rarity: 'rare' },
    circuit: { name: 'Circuit', rarity: 'epic' },
    jade: { name: 'Jade', rarity: 'epic' },
    lava: { name: 'Lampe à lave', rarity: 'epic' },
    marble: { name: 'Marbre', rarity: 'epic' },
    sakura: { name: 'Cerisier', rarity: 'epic' },
    synthwave: { name: 'Synthwave', rarity: 'epic' },
    toxic: { name: 'Toxique', rarity: 'epic' },
    aurora: { name: 'Aurore boréale', rarity: 'mythic' },
    chrome: { name: 'Chrome', rarity: 'mythic' },
    gold: { name: 'Lingot', rarity: 'mythic' },
    ruby: { name: 'Rubis', rarity: 'mythic' },
    stained: { name: 'Vitrail', rarity: 'mythic' },
    admin: { name: 'Admin', rarity: 'dev', role: true },
    owner: { name: 'Owner', rarity: 'owner', role: true },
  };
  // Ce qui ne va pas ensemble (un sweat et une écharpe) : le dernier mis gagne, l'autre est retiré
  function compatible(look, last) {
    const out = { ...look };
    const worn = SLOTS.map((s) => s.id).filter((s) => ITEMS[out[s]]);
    for (const a of [last, ...worn.filter((s) => s !== last)]) {
      if (!ITEMS[out[a]]) continue;
      for (const b of worn) if (b !== a && ITEMS[out[b]] && (ITEMS[out[a]].without?.includes(b) || ITEMS[out[b]].without?.includes(a))) delete out[b];
    }
    return out;
  }
  const n = (s, k) => s[k] || 0;
  const files = (s) => n(s, 'downloads') + n(s, 'conversions');
  const GB = 1024 ** 3;
  // Les succès : un défi, une progression, une récompense
  const TROPHIES = [
    { id: 'first-dl', name: 'Premier pas', desc: 'Faire ton premier téléchargement', icon: 'download', rarity: 'basic', reward: 'cap', goal: 1, value: (s) => n(s, 'downloads') },
    { id: 'dl-2', name: 'Ça s’enchaîne', desc: 'Faire 2 téléchargements', icon: 'download', rarity: 'basic', reward: 'bowtie', goal: 2, value: (s) => n(s, 'downloads') },
    { id: 'first-cv', name: 'Transformiste', desc: 'Convertir un premier fichier', icon: 'convert', rarity: 'basic', reward: 'glasses', goal: 1, value: (s) => n(s, 'conversions') },
    { id: 'photo', name: 'Photographe', desc: 'Convertir une photo', icon: 'image', rarity: 'basic', reward: 'beret', goal: 1, value: (s) => n(s, 'photos') },
    { id: 'keep', name: 'Collectionneur', desc: 'Garder un fichier dans ta bibliothèque', icon: 'bookmark', rarity: 'basic', reward: 'scarf', goal: 1, value: (s) => n(s, 'keeps') },
    { id: 'dress', name: 'Coquet', desc: 'Changer 3 fois la tenue de Konverto', icon: 'spark', rarity: 'basic', reward: 'headband', goal: 3, value: (s) => n(s, 'outfits') },
    { id: 'dl-10', name: 'Habitué', desc: 'Faire 10 téléchargements', icon: 'download', rarity: 'rare', reward: 'party', goal: 10, value: (s) => n(s, 'downloads') },
    { id: 'cv-10', name: 'Alchimiste', desc: 'Faire 10 conversions', icon: 'convert', rarity: 'rare', reward: 'sunglasses', goal: 10, value: (s) => n(s, 'conversions') },
    { id: 'gif-3', name: 'Roi du GIF', desc: 'Créer 3 GIF', icon: 'image', rarity: 'rare', reward: 'flowers', goal: 3, value: (s) => n(s, 'gifs') },
    { id: 'sound-5', name: 'Mélomane', desc: 'Enregistrer 5 sons (mp3, m4a…)', icon: 'music', rarity: 'rare', reward: 'dj', goal: 5, value: (s) => n(s, 'sounds') },
    { id: 'playlist', name: 'Playlist party', desc: 'Télécharger une playlist', icon: 'grid', rarity: 'rare', reward: 'sparkles', goal: 1, value: (s) => n(s, 'playlists') },
    { id: 'share', name: 'Star du quartier', desc: 'Partager ton Konverto', icon: 'spark', rarity: 'rare', reward: 'hearts', goal: 1, value: (s) => n(s, 'shares') },
    { id: 'fav-3', name: 'Coup de cœur', desc: 'Mettre 3 fichiers en favoris', icon: 'star', rarity: 'rare', reward: 'headbow', goal: 3, value: (s) => n(s, 'favs') },
    { id: 'dl-50', name: 'Accro', desc: 'Faire 50 téléchargements', icon: 'download', rarity: 'epic', reward: 'wizard', goal: 50, value: (s) => n(s, 'downloads') },
    { id: 'cv-50', name: 'Grand alchimiste', desc: 'Faire 50 conversions', icon: 'convert', rarity: 'epic', reward: 'cape', goal: 50, value: (s) => n(s, 'conversions') },
    { id: 'night', name: 'Noctambule', desc: 'Télécharger entre minuit et 5 h', icon: 'clock', rarity: 'epic', reward: 'nightcap', goal: 1, value: (s) => n(s, 'night') },
    { id: 'days-7', name: 'Fidèle', desc: 'Utiliser Konvert 7 jours différents', icon: 'check', rarity: 'epic', reward: 'halo', goal: 7, value: (s) => (s.days || []).length },
    { id: 'gb-1', name: 'Poids lourd', desc: 'Enregistrer 1 Go de fichiers', icon: 'folder', rarity: 'epic', reward: 'wings', goal: 1, value: (s) => Math.floor((n(s, 'bytes') / GB) * 10) / 10 },
    { id: 'files-250', name: 'Légende', desc: 'Atteindre 250 fichiers', icon: 'trophy', rarity: 'mythic', reward: 'crown', goal: 250, value: files },
    { id: 'formats-10', name: 'Touche-à-tout', desc: 'Utiliser 10 formats différents', icon: 'grid', rarity: 'mythic', reward: 'aura', goal: 10, value: (s) => Object.keys(s.formats || {}).length },
    { id: 'gb-10', name: 'Titan', desc: 'Enregistrer 10 Go de fichiers', icon: 'folder', rarity: 'mythic', reward: 'goldwings', goal: 10, value: (s) => Math.floor((n(s, 'bytes') / GB) * 10) / 10 },
    { id: 'all', name: 'Hall of Fame', desc: 'Débloquer tous les autres succès', icon: 'trophy', rarity: 'mythic', reward: 'color:gold', goal: 21, value: (s, done) => done.filter((id) => id !== 'all').length },
  ];
  // Défis de la semaine : 3 défis qui changent chaque lundi, les mêmes pour tout le monde.
  // Réussir les 3 donne l'habit de la semaine (il revient toutes les 6 semaines).
  const WEEKLY_ITEMS = ['tophat', 'propeller', 'monocle', 'medal', 'bandana', 'snow'];
  const WEEKLY_XP = 15;
  const delta = (key) => (s, base) => Math.max(0, n(s, key) - n(base, key));
  const WEEKLY_POOL = {
    easy: [
      { id: 'w-dl-3', desc: 'Faire 3 téléchargements', icon: 'download', goal: 3, value: delta('downloads') },
      { id: 'w-cv-3', desc: 'Faire 3 conversions', icon: 'convert', goal: 3, value: delta('conversions') },
      { id: 'w-keep-2', desc: 'Garder 2 fichiers dans ta bibliothèque', icon: 'bookmark', goal: 2, value: delta('keeps') },
      { id: 'w-fav-2', desc: 'Mettre 2 fichiers en favoris', icon: 'star', goal: 2, value: delta('favs') },
      { id: 'w-dress-2', desc: 'Changer 2 fois la tenue de Konverto', icon: 'ghost', goal: 2, value: delta('outfits') },
      { id: 'w-gif-1', desc: 'Créer un GIF', icon: 'image', goal: 1, value: delta('gifs') },
    ],
    medium: [
      { id: 'w-sound-3', desc: 'Enregistrer 3 sons', icon: 'music', goal: 3, value: delta('sounds') },
      { id: 'w-photo-2', desc: 'Convertir 2 photos', icon: 'image', goal: 2, value: delta('photos') },
      { id: 'w-share-1', desc: 'Partager ton Konverto', icon: 'share', goal: 1, value: delta('shares') },
      { id: 'w-days-3', desc: 'Utiliser Konvert 3 jours cette semaine', icon: 'clock', goal: 3, value: (s, base, start) => (s.days || []).filter((d) => d >= start).length },
      { id: 'w-playlist-1', desc: 'Télécharger une playlist', icon: 'grid', goal: 1, value: delta('playlists') },
    ],
    hard: [
      { id: 'w-dl-8', desc: 'Faire 8 téléchargements', icon: 'download', goal: 8, value: delta('downloads') },
      { id: 'w-cv-6', desc: 'Faire 6 conversions', icon: 'convert', goal: 6, value: delta('conversions') },
      { id: 'w-formats-3', desc: 'Utiliser 3 formats différents', icon: 'grid', goal: 3, value: (s, base) => Object.keys(s.formats || {}).filter((f) => (s.formats[f] || 0) > ((base.formats || {})[f] || 0)).length },
      { id: 'w-files-10', desc: 'Enregistrer 10 fichiers', icon: 'folder', goal: 10, value: (s, base) => Math.max(0, files(s) - files(base)) },
    ],
  };
  // Lundi de la semaine, à minuit (heure de l'ordinateur)
  function weekStart(d = new Date()) {
    const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
    return m;
  }
  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // Jours d'affilée jusqu'à aujourd'hui. Pas encore venu aujourd'hui : celle d'hier tient jusqu'à minuit.
  const STREAK = Object.entries(ITEMS).filter(([, it]) => it.streak).map(([item, it]) => ({ item, days: it.streak }));
  function streakOf(days = [], now = new Date()) {
    const all = new Set(days);
    const back = (i) => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 12));
    const today = all.has(back(0));
    let n = 0;
    while (all.has(back(n + (today ? 0 : 1)))) n++;
    const week = Array.from({ length: 7 }, (_, i) => ({ day: back(6 - i), on: all.has(back(6 - i)) }));
    return { n, today, week, next: STREAK.find((r) => r.days > n) || null };
  }
  // Événements : l'habit est à ceux qui ouvrent Konvert trois jours différents avant la fin. Les jours voyagent déjà entre les appareils.
  const EVENTS = [
    { id: 'newyear', name: 'Nouvel An', from: [12, 27], to: [1, 6] },
    { id: 'valentine', name: 'Saint-Valentin', from: [2, 9], to: [2, 16] },
    { id: 'spring', name: 'Printemps', from: [3, 20], to: [3, 29] },
    { id: 'summer', name: 'Été', from: [7, 10], to: [7, 20] },
    { id: 'halloween', name: 'Halloween', from: [10, 24], to: [11, 1] },
    { id: 'christmas', name: 'Noël', from: [12, 17], to: [12, 26] },
  ].map((e) => ({ ...e, days: 3, item: Object.keys(ITEMS).find((id) => ITEMS[id].event === e.id) }));
  // L'événement en cours, ou le prochain. start et end : premier et dernier jour ; ends : minuit après le dernier
  function event(now = new Date()) {
    const y = now.getFullYear();
    const all = [y - 1, y, y + 1].flatMap((year) => EVENTS.map((e) => {
      const last = new Date(e.to[0] < e.from[0] ? year + 1 : year, e.to[0] - 1, e.to[1]);
      const first = new Date(year, e.from[0] - 1, e.from[1]);
      return { ...e, starts: first.getTime(), start: isoDay(first), end: isoDay(last), ends: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).getTime() };
    })).sort((a, b) => a.starts - b.starts);
    const e = all.find((x) => x.ends > now.getTime());
    return { ...e, on: e.starts <= now.getTime() };
  }
  const eventDays = (days = [], e) => Math.min(e.days, days.filter((d) => d >= e.start && d <= e.end).length);
  // Ce que la saison donne aujourd'hui : l'habit du mois, et celui de l'événement s'il est gagné
  function seasonal(days, now = new Date()) {
    const e = event(now);
    return [...Object.keys(ITEMS).filter((id) => ITEMS[id].season === now.getMonth()), ...(e.on && eventDays(days, e) >= e.days ? [e.item] : [])];
  }
  // Numéro de semaine depuis un lundi de référence : le même partout
  const weekIndex = (d = new Date()) => Math.round((weekStart(d) - new Date(2024, 0, 1)) / (7 * 864e5));
  const hash = (x) => { x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); return (x ^ (x >>> 16)) >>> 0; };
  function weekly(d = new Date()) {
    const i = weekIndex(d);
    const start = weekStart(d);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const pick = (list, salt) => list[hash(i * 31 + salt) % list.length];
    return {
      key: isoDay(start),
      start: isoDay(start),
      ends: end.getTime(),
      item: WEEKLY_ITEMS[((i % WEEKLY_ITEMS.length) + WEEKLY_ITEMS.length) % WEEKLY_ITEMS.length],
      challenges: [pick(WEEKLY_POOL.easy, 1), pick(WEEKLY_POOL.medium, 2), pick(WEEKLY_POOL.hard, 3)],
    };
  }
  // Ce qu'il faut garder au début d'une semaine pour compter ses progrès
  const baseOf = (s) => ({ ...s, formats: { ...(s.formats || {}) }, days: undefined });
  // Couleurs : débloquées en montant de niveau
  const BODY = [
    { id: 'white', name: 'Blanc', level: 1 }, { id: 'cream', name: 'Crème', level: 2 }, { id: 'mint', name: 'Menthe', level: 3 },
    { id: 'sky', name: 'Ciel', level: 4 }, { id: 'lavender', name: 'Lavande', level: 5 }, { id: 'pink', name: 'Rose', level: 6 },
    { id: 'peach', name: 'Pêche', level: 7 }, { id: 'night', name: 'Nuit', level: 8 }, { id: 'gold', name: 'Or', trophy: 'all' },
  ];
  const ACCENT = [
    { id: 'orange', name: 'Orange', level: 1 }, { id: 'blue', name: 'Bleu', level: 2 }, { id: 'green', name: 'Vert', level: 3 },
    { id: 'pink', name: 'Rose', level: 4 }, { id: 'violet', name: 'Violet', level: 5 }, { id: 'gold', name: 'Or', level: 7 },
  ];
  const LEVELS = [0, 30, 80, 150, 250, 400, 600, 850, 1150, 1500];
  function levelOf(xp) {
    let lv = 1;
    LEVELS.forEach((need, i) => { if (xp >= need) lv = i + 1; });
    const cur = LEVELS[lv - 1], next = LEVELS[lv] ?? null;
    return { level: lv, xp, cur, next, pct: next ? (xp - cur) / (next - cur) : 1 };
  }
  // Succès gagnés à partir des statistiques (une fois gagné, il le reste)
  function evaluate(stats, earned = {}) {
    const done = Object.keys(earned).filter((id) => TROPHIES.some((t) => t.id === id));
    const fresh = [];
    for (let pass = 0; pass < 2; pass++) {
      for (const t of TROPHIES) {
        if (done.includes(t.id)) continue;
        if (t.value(stats, done) >= t.goal) { done.push(t.id); fresh.push(t); }
      }
    }
    const xp = done.reduce((sum, id) => sum + RARITY[TROPHIES.find((t) => t.id === id).rarity].xp, 0);
    return { done, fresh, xp, level: levelOf(xp) };
  }
  function owned(done, kept = []) {
    const month = new Date().getMonth();
    const items = new Set();
    TROPHIES.forEach((t) => { if (done.includes(t.id) && ITEMS[t.reward]) items.add(t.reward); });
    Object.entries(ITEMS).forEach(([id, it]) => { if (it.season === month || kept.includes(id)) items.add(id); });
    return items;
  }
  /* Coffres surprises : un par niveau gagné, un par semaine de défis réussie, un tous les 10 fichiers.
     Ils donnent les habits et les skins qu'aucun succès, défi ou saison ne donne. */
  const CHEST_FILES = 10;
  const CHEST_ODDS = { basic: 50, rare: 30, epic: 15, mythic: 5 };
  const inChest = Object.fromEntries([
    ...Object.entries(ITEMS).filter(([id, it]) => it.file && !it.weekly && it.season === undefined && !TROPHIES.some((t) => t.reward === id)),
    ...Object.entries(SKINS).filter(([, s]) => !s.role),
  ]);
  const chestsEarned = (stats, level, weeks = 0) => level - 1 + weeks + Math.floor(files(stats) / CHEST_FILES);
  const filesToChest = (stats) => CHEST_FILES - (files(stats) % CHEST_FILES);
  // Tire une rareté, puis un objet de cette rareté, parmi ce qu'on n'a pas encore
  function openChest(have, random = Math.random) {
    const left = Object.keys(inChest).filter((id) => !have.has(id));
    if (!left.length) return null;
    const odds = Object.entries(CHEST_ODDS).filter(([r]) => left.some((id) => inChest[id].rarity === r));
    let x = random() * odds.reduce((sum, [, o]) => sum + o, 0);
    const rarity = (odds.find(([, o]) => (x -= o) < 0) || odds[odds.length - 1])[0];
    const pool = left.filter((id) => inChest[id].rarity === rarity);
    return pool[Math.floor(random() * pool.length)];
  }
  const slotOf = (id) => ITEMS[id]?.slot || (SKINS[id] ? 'skin' : null);
  const trophyFor = (itemId) => TROPHIES.find((t) => t.reward === itemId);
  window.KWardrobe = { STREAK, streakOf, event, eventDays, seasonal, isoDay, inChest, chestsEarned, filesToChest, openChest, slotOf, RARITY, SLOTS, ITEMS, SKINS, compatible, TROPHIES, BODY, ACCENT, levelOf, evaluate, owned, trophyFor, weekly, baseOf, WEEKLY_XP, WEEKLY_ITEMS };
})();
