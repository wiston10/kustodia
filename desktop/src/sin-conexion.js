const enlace = document.getElementById('reintentar');
enlace.href = new URLSearchParams(location.search).get('volver');
addEventListener('online', () => enlace.click());
