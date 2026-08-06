/* ============================================================
   SmartAttend — MapPicker
   Tiny Leaflet wrapper for placing a location pin (+ optional
   radius circle) inside a modal. Used by branch & geofence edit.
============================================================ */

const MapPicker = (() => {
  const _instances = {};                 // containerId -> { map, marker, circle }
  const DEFAULT = { lat: 5.6037, lng: -0.1870 }; // Accra fallback

  function mount(containerId, opts = {}) {
    const el = document.getElementById(containerId);
    if (!el || typeof L === 'undefined') return; // Leaflet not loaded yet

    const lat = Number(opts.lat) || DEFAULT.lat;
    const lng = Number(opts.lng) || DEFAULT.lng;
    const onPick = typeof opts.onPick === 'function' ? opts.onPick : () => {};

    // Tear down any prior map on this container (modals reopen repeatedly).
    destroy(containerId);

    const map = L.map(el, { zoomControl: true, attributionControl: false })
      .setView([lat, lng], opts.zoom || 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);

    const marker = L.marker([lat, lng], { draggable: true }).addTo(map);

    let circle = null;
    if (opts.radius) {
      circle = L.circle([lat, lng], { radius: Number(opts.radius), color: '#4F6CF7', fillOpacity: 0.12 }).addTo(map);
    }

    const apply = (ll) => {
      marker.setLatLng(ll);
      if (circle) circle.setLatLng(ll);
      onPick(+ll.lat.toFixed(6), +ll.lng.toFixed(6));
    };
    map.on('click', (e) => apply(e.latlng));
    marker.on('dragend', () => apply(marker.getLatLng()));

    _instances[containerId] = { map, marker, circle };

    // The container is usually hidden until the modal opens — recompute size.
    setTimeout(() => map.invalidateSize(), 60);
    setTimeout(() => map.invalidateSize(), 300);
    return _instances[containerId];
  }

  // Move the pin programmatically (e.g. after "Use My Current Location").
  function setLatLng(containerId, lat, lng) {
    const inst = _instances[containerId];
    if (!inst) return;
    const ll = [Number(lat), Number(lng)];
    inst.marker.setLatLng(ll);
    if (inst.circle) inst.circle.setLatLng(ll);
    inst.map.setView(ll, inst.map.getZoom());
  }

  function setRadius(containerId, radius) {
    const inst = _instances[containerId];
    if (inst && inst.circle) inst.circle.setRadius(Number(radius) || 0);
  }

  function destroy(containerId) {
    const inst = _instances[containerId];
    if (inst) { try { inst.map.remove(); } catch (_) {} delete _instances[containerId]; }
  }

  return { mount, setLatLng, setRadius, destroy };
})();
