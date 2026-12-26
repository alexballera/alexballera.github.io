// Algunas páginas (p. ej. /blog/posts/ y /en/blog) no tienen estos elementos:
// el encadenamiento opcional evita el TypeError en consola.
document.querySelector('.hamburger')?.addEventListener('click', () => {
  // Toggle the 'expanded' class to show or hide the menu
  document.querySelector('.nav-links')?.classList.toggle('expanded');

  // Toggle the 'active' class for the hamburger icon
  document.querySelector('.hamburger')?.classList.toggle('active');
});

document.querySelector('#moreProjects')?.addEventListener('click', () => {
  // Expand the projects container and hide the "more" button
  const contenedor = document.querySelector('#containerProjects');
  contenedor?.classList.remove('h-[150vh]');
  contenedor?.classList.remove('h-auto');
  document.querySelector('#moreProjects')?.classList.add('hidden');
});
