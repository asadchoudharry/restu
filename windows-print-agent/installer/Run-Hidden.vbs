' ZillBill Print Agent - hidden launcher (v1.3.2)
' Runs the given command with NO window at all. powershell.exe with
' -WindowStyle Hidden still flashes a blue console window before it
' hides; wscript with window style 0 never shows one.
Dim shell, cmd, i
Set shell = CreateObject("WScript.Shell")
cmd = ""
For i = 0 To WScript.Arguments.Count - 1
  If i > 0 Then cmd = cmd & " "
  cmd = cmd & """" & WScript.Arguments(i) & """"
Next
If Len(cmd) > 0 Then shell.Run cmd, 0, False
