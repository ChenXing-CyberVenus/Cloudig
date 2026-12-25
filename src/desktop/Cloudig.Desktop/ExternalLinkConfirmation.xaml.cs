using System.Windows;
using System.Windows.Media;

namespace Cloudig.Desktop;

internal enum LinkAccess { Allowed, Untrusted, Isolated, Unavailable }

public partial class ExternalLinkConfirmation : Window
{
    internal ExternalLinkConfirmation(Window owner, Uri target, LinkAccess access, bool night, bool en, bool audit)
    {
        InitializeComponent();
        Owner = owner;
        var local = target.IsFile;
        var blocked = access != LinkAccess.Allowed;
        var accent = Brush(night ? "#FFA92E" : "#A52525");
        Foreground = Brush(night ? "#E2E1E1" : "#2D2D2D");
        Card.Background = Brush(night ? "#303038" : "#F2E7D8");
        Card.BorderBrush = Destination.BorderBrush = Brush(night ? "#65616E" : "#B4A08A");
        Destination.Background = Brush(night ? "#25252D" : "#FAF3E9");
        Warning.Stroke = Site.Foreground = accent;
        Address.Foreground = Foreground;
        Address.CaretBrush = accent;
        Site.Text = local ? (en ? "Local HTML example" : "本地 HTML 范例") : target.IdnHost;
        Address.Text = local ? target.LocalPath : target.AbsoluteUri;
        System.Windows.Automation.AutomationProperties.SetName(Address, en ? "Destination" : "目标地址");
        Heading.Text = blocked ? (en ? "Link blocked" : "已阻止打开外部链接")
            : local ? (en ? "Open this example in Chrome?" : "在 Chrome 中打开范例？")
            : (en ? "Open in your browser?" : "在浏览器中打开链接？");
        Title = Heading.Text;
        Reason.Text = access switch
        {
            LinkAccess.Untrusted => en
                ? "This file is marked Untrusted. Opening an external site could reveal your visit."
                : "此文件的信任等级为「不信任」。外部网站可能记录你的访问，采云已阻止跳转。",
            LinkAccess.Isolated => en
                ? "This file is in an isolated folder. Opening an external site could reveal your visit."
                : "此文件位于不信任目录，已被隔离。为避免向外部网站发送访问请求，采云已阻止跳转。",
            LinkAccess.Allowed when local => en
                ? "Chrome may run scripts and load online content outside Cloudig’s protection. Only open examples you trust."
                : "离开采云后，Chrome 可能运行范例中的脚本并访问网络。请确认你信任此文件。",
            LinkAccess.Allowed => en
                ? "This site may see your visit and use your signed-in account. Check the address before opening. Avoid unfamiliar downloads and requests for passwords."
                : "外部网站可能记录你的访问，并使用浏览器中已登录的账号。请核对网址，谨防诱导登录或下载文件。",
            _ => en
                ? "Cloudig could not verify the source. Reopen the document and try again."
                : "采云无法核实链接来源，已阻止跳转。请重新打开文档后再试。"
        };
        CancelAction.Content = blocked ? (en ? "Close" : "关闭") : (en ? "Cancel" : "取消");
        CancelAction.Background = Card.Background;
        CancelAction.Foreground = CancelAction.BorderBrush = accent;
        OpenAction.Visibility = blocked ? Visibility.Collapsed : Visibility.Visible;
        OpenAction.IsEnabled = !blocked;
        OpenAction.Content = local ? (en ? "Open in Chrome" : "用 Chrome 打开") : (en ? "Open in browser" : "在浏览器中打开");
        OpenAction.Background = OpenAction.BorderBrush = Brush(night ? "#5125A5" : "#A52525");
        OpenAction.Foreground = Brush(night ? "#FFA92E" : "#FFFFFF");

        ShowActivated = !audit;
        WindowStartupLocation = WindowStartupLocation.CenterOwner;
        if (audit) { WindowStartupLocation = WindowStartupLocation.Manual; Left = owner.Left; Top = owner.Top; }
        Loaded += (_, _) => { if (!audit) CancelAction.Focus(); };
    }

    private static SolidColorBrush Brush(string hex) => new((Color)ColorConverter.ConvertFromString(hex));
    private void Confirm(object sender, RoutedEventArgs e) { if (OpenAction.IsEnabled) DialogResult = true; }
}
