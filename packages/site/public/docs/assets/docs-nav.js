if (!matchMedia('(min-width: 960px)').matches) {
  const nav = document.getElementById('docs-nav');
  if (nav) nav.open = false;
}