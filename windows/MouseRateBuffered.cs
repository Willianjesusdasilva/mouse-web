using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public sealed class MouseRate : Form {
  [StructLayout(LayoutKind.Sequential)]
  struct Registration { public ushort page, usage; public uint flags; public IntPtr target; }
  [StructLayout(LayoutKind.Sequential)]
  struct Header { public uint type, size; public IntPtr device, param; }
  [DllImport("user32.dll", SetLastError=true)]
  static extern bool RegisterRawInputDevices(Registration[] entries, uint count, uint size);
  [DllImport("user32.dll", SetLastError=true)]
  static extern uint GetRawInputData(IntPtr raw, uint command, IntPtr data, ref uint size, uint header);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  static extern uint GetRawInputDeviceInfo(IntPtr device, uint command, System.Text.StringBuilder data, ref uint size);

  [DllImport("user32.dll", SetLastError=true)]
  static extern uint GetRawInputBuffer(IntPtr data, ref uint size, uint header);
  readonly IntPtr batch = Marshal.AllocHGlobal(65536);
  uint batched = 0, maxBatch = 0, errors = 0;
  readonly Dictionary<IntPtr,bool> matches = new Dictionary<IntPtr,bool>();
  readonly Stopwatch clock = new Stopwatch();
  readonly int[] movement;
  readonly int[] reports;
  readonly long[] deltas;
  readonly int seconds;
  readonly IntPtr buffer = Marshal.AllocHGlobal(128);
  readonly uint headerSize = (uint)Marshal.SizeOf(typeof(Header));

  MouseRate(int duration) {
    seconds = duration;
    movement = new int[duration * 4];
    reports = new int[duration * 4];
    deltas = new long[duration * 4];
    Text = "Teste Logitech LIGHTSPEED";
    Width = 550;
    Height = 220;
    StartPosition = FormStartPosition.CenterScreen;
    TopMost = true;
    var help = new Label { Text = "Clique em Iniciar. Em seguida, faça movimentos rápidos e largos de um lado para o outro por 12 segundos. Mantenha esta janela em foco.", Dock = DockStyle.Top, Height = 65, Padding = new Padding(12) };
    var start = new Button { Text = "Iniciar 12 segundos", Dock = DockStyle.Top, Height = 40 };
    start.Click += (sender, args) => {
      start.Enabled = false;
      help.Text = "Capturando: mexa o mouse rapidamente sem clicar fora desta janela.";
      clock.Start();
      Console.WriteLine("CAPTURA INICIADA EM PRIMEIRO PLANO");
    };
    Controls.Add(start);
    Controls.Add(help);
    Shown += (sender, args) => { Activate(); start.Focus(); };
    var item = new Registration { page=1, usage=2, flags=0, target=Handle };
    if (!RegisterRawInputDevices(new[] { item }, 1, (uint)Marshal.SizeOf(typeof(Registration))))
      throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  }

  void Count(IntPtr item, int bin) {
    if (bin >= reports.Length || Marshal.ReadInt32(item) != 0) return;
    var device = Marshal.ReadIntPtr(item, 8);
    bool match;
    if (!matches.TryGetValue(device, out match)) {
      uint size = 512;
      var name = new System.Text.StringBuilder((int)size);
      GetRawInputDeviceInfo(device, 0x20000007, name, ref size);
      match = name.ToString().ToUpperInvariant().Contains("VID_046D&PID_C54D");
      matches[device] = match;
    }
    if (!match) return;
    reports[bin]++;
    int x = Marshal.ReadInt32(item, (int)headerSize + 12);
    int y = Marshal.ReadInt32(item, (int)headerSize + 16);
    if (x != 0 || y != 0) movement[bin]++;
    deltas[bin] += Math.Max(Math.Abs((long)x), Math.Abs((long)y));
  }

  protected override void WndProc(ref Message m) {
    if (m.Msg == 0xff && clock.IsRunning) {
      uint length = 128;
      uint read = GetRawInputData(m.LParam, 0x10000003, buffer, ref length, headerSize);
      int bin = (int)(clock.ElapsedMilliseconds / 250);
      if (read >= headerSize + 24 && read <= 128) Count(buffer, bin);
      for (int pass = 0; pass < 8; pass++) {
        uint size = 65536;
        uint count = GetRawInputBuffer(batch, ref size, headerSize);
        if (count == 0) break;
        if (count == uint.MaxValue) { errors++; break; }
        maxBatch = Math.Max(maxBatch, count);
        batched += count;
        IntPtr entry = batch;
        for (uint j = 0; j < count; j++) {
          int bytes = Marshal.ReadInt32(entry, 4);
          if (bytes < headerSize || entry.ToInt64() + bytes > batch.ToInt64() + 65536) { errors++; break; }
          if (bytes >= headerSize + 24) Count(entry, bin);
          int alignment = IntPtr.Size;
          entry = IntPtr.Add(entry, (bytes + alignment - 1) & ~(alignment - 1));
        }
      }
    }
    base.WndProc(ref m);
  }

  public static void Measure(int seconds) {
    var reader = new MouseRate(seconds);
    using (var timer = new Timer()) {
      timer.Interval = 100;
      var wait = Stopwatch.StartNew();
      timer.Tick += (sender, args) => {
        if (!reader.clock.IsRunning && wait.Elapsed.TotalSeconds < 100) return;
        if (reader.clock.IsRunning && reader.clock.Elapsed.TotalSeconds < reader.seconds) return;
        reader.clock.Stop();
        timer.Stop();
        reader.Close();
      };
      Console.WriteLine("JANELA PRONTA");
      timer.Start();
      Application.Run(reader);
    }
    int total = 0, peak = 0, peakMoving = 0, peakSecond = 0;
    for (int i=0; i<reader.reports.Length; i++) {
      int n = reader.reports[i];
      total += n;
      peak = Math.Max(peak, n * 4);
      peakMoving = Math.Max(peakMoving, reader.movement[i] * 4);
      if (i >= 3) peakSecond = Math.Max(peakSecond, n + reader.reports[i-1] + reader.reports[i-2] + reader.reports[i-3]);
      if (n >= 50) Console.WriteLine("t={0:F2}s reports={1} moving={2} delta={3}", i / 4.0, n, reader.movement[i], reader.deltas[i]);
    }
    Console.WriteLine("TOTAL={0} PEAK_250MS_HZ={1} PEAK_MOVING_250MS_HZ={2} PEAK_ONE_SECOND_HZ={3}",total,peak,peakMoving,peakSecond);
    Console.WriteLine("BATCHED={0} MAX_BATCH={1} BUFFER_ERRORS={2}", reader.batched, reader.maxBatch, reader.errors);
    Marshal.FreeHGlobal(reader.batch);
    reader.Dispose();
    Marshal.FreeHGlobal(reader.buffer);
  }
}
