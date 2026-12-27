Add-Type -Path "$PSScriptRoot/MouseRateBuffered.cs" -ReferencedAssemblies System.Windows.Forms
[MouseRate]::Measure(12)
