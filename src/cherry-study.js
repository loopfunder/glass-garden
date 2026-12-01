// Plates interpret the rose petals, sage foliage and spreading boughs of accepted bed g003.
export const cherryStages = [
  {
    id: 'germinating', label: 'Germinating', feature: 'The first root',
    alt: 'A split cherry stone with a curling pale root and a small green shoot.',
    observation: 'The stone splits along its seam. A pale root curves away from the green shoot, with fine hairs along its length.',
  },
  {
    id: 'leaf', label: 'Leaf', feature: 'A serrated edge',
    alt: 'Pointed sage leaves spread along a forked cherry twig, with fine side veins and toothed margins.',
    observation: 'Follow a side vein from the midrib to the saw-toothed edge. The youngest leaves carry a wash of copper.',
  },
  {
    id: 'bud', label: 'Bud', feature: 'Colour under cover',
    alt: 'Clusters of closed rose buds rise from brown scales along a branched cherry spur.',
    observation: 'Rose shows between the loosening bud scales. Each short spur carries a cluster, with the outer buds already swelling.',
  },
  {
    id: 'bloom', label: 'Bloom', feature: 'Inside the flower',
    alt: 'A layered cherry bough bears overlapping rose blossoms, golden anthers, dark buds and veined sage leaves.',
    observation: 'Five thin petals overlap around a brush of gold anthers. In the turned flowers, the darker calyx shows beneath the pink.',
  },
  {
    id: 'seed', label: 'Seed', feature: 'Inside the stone',
    alt: 'Ripe cherries hang on slender stems near a cut fruit and a ridged stone enclosing the seed.',
    observation: 'The petals have fallen. A cherry ripens on its long stalk, its flesh surrounding the hard stone that protects the seed.',
  },
].map(stage => ({ ...stage, image: `./src/cherry/${stage.id}.webp` }));

export function createCherryStudy() {
  const study = document.getElementById('cherry-study');
  const figure = document.getElementById('study-image');
  const controls = document.getElementById('study-stages');
  const detail = document.getElementById('flower-detail');
  const bloom = cherryStages.find(stage => stage.id === 'bloom');
  detail.addEventListener('click', () => {
    const inspect = detail.getAttribute('aria-pressed') === 'false';
    detail.setAttribute('aria-pressed', String(inspect));
    figure.alt = inspect ? 'Enlarged cherry blossom with branching rose veins, golden anthers, and a separate petal turned to show its curled edge.' : bloom.alt;
    figure.src = inspect ? './src/cherry/flower.webp' : bloom.image;
    document.getElementById('study-figure').textContent = inspect ? 'Fig. IV · detail' : 'Fig. IV';
    document.getElementById('study-observation').textContent = inspect
      ? 'Fine veins fan out from each petal’s base. The separated petal shows its narrow attachment and the curl of its outer rim.'
      : bloom.observation;
  });
  const links = cherryStages.map(stage => {
    const link = document.createElement('a');
    link.href = `#g003/${stage.id}`;
    const thumbnail = document.createElement('img');
    thumbnail.alt = '';
    thumbnail.loading = 'lazy';
    thumbnail.src = stage.image;
    link.append(thumbnail, document.createTextNode(stage.label));
    controls.append(link);
    return link;
  });

  controls.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const index = links.indexOf(event.target);
    if (index < 0) return;
    const last = links.length - 1;
    const target = { ArrowLeft: (index + last) % links.length, ArrowRight: (index + 1) % links.length, Home: 0, End: last }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    links[target].focus();
    links[target].click();
  });

  return function renderStudy(stageId) {
    study.hidden = !stageId;
    if (!stageId) return;
    const index = cherryStages.findIndex(stage => stage.id === stageId);
    const stage = cherryStages[index];
    detail.hidden = stage.id !== 'bloom';
    detail.setAttribute('aria-pressed', 'false');
    figure.alt = stage.alt;
    figure.src = stage.image;
    document.getElementById('study-figure').textContent = `Fig. ${['I', 'II', 'III', 'IV', 'V'][index]}`;
    document.getElementById('study-count').textContent = `${index + 1} of ${links.length}`;
    document.getElementById('study-feature').textContent = stage.feature;
    document.getElementById('study-observation').textContent = stage.observation;
    links.forEach((link, i) => {
      if (i === index) link.setAttribute('aria-current', 'step');
      else link.removeAttribute('aria-current');
    });
  };
}
