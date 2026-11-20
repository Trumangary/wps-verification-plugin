' ============================================================
'  WPS 校对助手 - 静默启动（双击后不出现任何窗口）
'  作用：注册开机自启（可行时）+ 后台启动宿主；宿主保持本地服务在线，
'        打开 Word 即可加载「校对助手」选项卡。
'  运行时按优先级探测：包内 runtime > PATH > Program Files > 兼容路径
' ============================================================
Option Explicit

Dim fso, sh, dir, node, host, reg, base, sub_, cmd, pf, pf86, rc

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

dir = fso.GetParentFolderName(WScript.ScriptFullName)

' ① 包内便携运行时（部署包默认携带，目标机无需安装 Node）
node = dir & "\runtime\node.exe"

' ② PATH 中的 node
If Not fso.FileExists(node) Then node = FindOnPath("node.exe")

' ③ Program Files\nodejs
If Not fso.FileExists(node) Then
  pf = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
  If fso.FileExists(pf) Then node = pf
End If
If Not fso.FileExists(node) Then
  pf86 = sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\nodejs\node.exe"
  If fso.FileExists(pf86) Then node = pf86
End If

' ④ 兼容：开发机 WorkBuddy 托管的 Node
If Not fso.FileExists(node) Then
  base = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.workbuddy\binaries\node\versions"
  If fso.FolderExists(base) Then
    For Each sub_ In fso.GetFolder(base).SubFolders
      If fso.FileExists(sub_.Path & "\node.exe") Then node = sub_.Path & "\node.exe"
    Next
  End If
End If

If Not fso.FileExists(node) Then
  MsgBox "未找到 Node.js 运行时。" & vbCrLf & vbCrLf & _
         "请确认部署目录内含 runtime\node.exe，或在本机安装 Node.js 18 以上版本。" & vbCrLf & vbCrLf & _
         "也可设置环境变量 WPS_PROOFREADER_NODE 指向 node.exe。", 16, "WPS 校对助手"
  WScript.Quit 1
End If

reg = dir & "\deploy\register-host.js"
host = dir & "\local-service\host.js"

If fso.FileExists(reg) Then
  cmd = """" & node & """ """ & reg & """ --now"
Else
  cmd = """" & node & """ """ & host & """"
End If

' 0 = 完全不显示窗口；False = 不等待退出
On Error Resume Next
sh.Run cmd, 0, False
rc = Err.Number
On Error GoTo 0

If rc <> 0 Then
  MsgBox "启动失败（错误码 " & rc & "）。" & vbCrLf & vbCrLf & _
         "请双击「查看后台状态.cmd」查看日志，或手动执行：" & vbCrLf & cmd, 16, "WPS 校对助手"
  WScript.Quit 1
End If

' 在 PATH 中查找可执行文件，返回首个命中路径（未命中返回空串）
Function FindOnPath(exeName)
  Dim exec, line
  FindOnPath = ""
  On Error Resume Next
  Set exec = sh.Exec("where " & exeName)
  If Err.Number <> 0 Then Exit Function
  line = exec.StdOut.ReadLine()
  If Err.Number = 0 Then FindOnPath = Trim(line)
  On Error GoTo 0
End Function
