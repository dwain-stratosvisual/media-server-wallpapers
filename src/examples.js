(function (root) {
  const gx3p = (role, pcName, n) => ({
    role, pcName, model: 'GX3+',
    ports: [
      { port: 'A - d3Net', speed: '10G', ip: `192.168.10.${200 + n}` },
      { port: 'B - sACN', speed: '10G', ip: `192.168.20.${200 + n}` },
      { port: 'C - Media', speed: '10G', ip: `192.168.30.${200 + n}` },
      { port: 'E - Media', speed: '100G', ip: `192.168.30.${220 + n}` },
    ],
  });
  const gx3 = (role, pcName, n) => ({
    role, pcName, model: 'GX3',
    ports: [
      { port: 'A - d3Net', speed: '1G', ip: `192.168.10.${200 + n}` },
      { port: 'B - sACN', speed: '10G', ip: `192.168.20.${200 + n}` },
      { port: 'C - Media', speed: '10G', ip: `192.168.30.${200 + n}` },
      { port: 'D - Media', speed: '100G', ip: `192.168.30.${220 + n}` },
    ],
  });

  function baseShow(name) {
    return {
      version: 1,
      name,
      display: { width: 1920, height: 1080, scaling: 'auto' },
      options: {
        showModel: true,
        showSpeed: true,
        fileName: '{nn}_{role}_{pcname}',
        deployFolder: '',
      },
      machines: [],
    };
  }

  function newShow() {
    const s = baseShow('New Show');
    s.machines.push({
      role: 'Director', pcName: 'show-dir', model: 'GX3+',
      ports: [
        { port: 'A - d3Net', speed: '10G', ip: '192.168.10.201' },
        { port: 'B - sACN', speed: '10G', ip: '192.168.20.201' },
        { port: 'C - Media', speed: '10G', ip: '192.168.30.201' },
      ],
    });
    return s;
  }

  function passionShow() {
    const s = baseShow('Passion Conference');
    s.machines = [
      gx3p('Director', 'passion-dir', 1),
      gx3p('Actor 1', 'passion-act1', 2),
      gx3p('Actor 2', 'passion-act2', 3),
      gx3p('Actor 3', 'passion-act3', 4),
      gx3p('Actor 4', 'passion-act4', 5),
      gx3('Actor 5', 'passion-act5', 6),
      gx3('Understudy', 'passion-UND', 7),
      {
        role: 'Editor', pcName: 'passion-media', model: 'Media Management PC',
        ports: [
          { port: 'Trunk - d3Net', speed: '10G', ip: '192.168.10.240' },
          { port: 'Trunk - sACN', speed: '10G', ip: '192.168.20.240' },
          { port: 'Trunk - Media', speed: '10G', ip: '192.168.30.240' },
          { port: 'Media', speed: '100G', ip: '192.168.30.220' },
        ],
      },
    ];
    return s;
  }

  root.EXAMPLES = { newShow, passionShow };
})(window);
