(() => {
  const language = document.documentElement.lang === 'pt-BR' ? 'pt' : document.documentElement.lang === 'en' ? 'en' : 'es';
  const copy = {
    es: {
      enable: 'Activar conteo', disable: 'Desactivar conteo',
      off: 'El conteo está desactivado en este dispositivo.', on: 'El conteo está activado en este dispositivo.',
    },
    en: {
      enable: 'Enable visit count', disable: 'Disable visit count',
      off: 'Visit counting is disabled on this device.', on: 'Visit counting is enabled on this device.',
    },
    pt: {
      enable: 'Ativar contagem', disable: 'Desativar contagem',
      off: 'A contagem está desativada neste dispositivo.', on: 'A contagem está ativada neste dispositivo.',
    },
  }[language];
  const optOutKey = 'anden.analytics-opt-out.v1';
  const button = document.querySelector('#analytics-toggle');
  const status = document.querySelector('#analytics-status');
  if (!button || !status) return;

  const storedOptOut = () => {
    try { return localStorage.getItem(optOutKey) === '1'; } catch (error) { return false; }
  };
  const update = () => {
    const disabled = storedOptOut();
    button.setAttribute('aria-checked', String(!disabled));
    button.classList.toggle('is-enabled', !disabled);
    button.textContent = disabled ? copy.enable : copy.disable;
    status.textContent = disabled ? copy.off : copy.on;
  };

  button.addEventListener('click', () => {
    if (storedOptOut()) window.AndenAnalytics?.enable();
    else window.AndenAnalytics?.disable();
    update();
  });
  window.AndenAnalytics?.init();
  update();
})();
