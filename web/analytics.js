'use strict';

(() => {
  const inactive = () => false;
  window.AndenAnalytics = Object.freeze({
    init: inactive, track: inactive, trackView: inactive,
    disable: inactive, enable: inactive, isEnabled: inactive,
    isOptedOut: () => true,
  });
  window.trackAnalyticsEvent = inactive;
})();
