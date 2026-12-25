using System.IO;
using System.Net.Http;
using System.Text.Json;

namespace Cloudig.Desktop;

public partial class MainWindow
{
    private async Task<JsonElement> WorkLibrariesAsync(JsonElement payload,CancellationToken token) {
        try {
            var service=_workComponents??throw new InvalidOperationException();
            var action=payload.GetProperty("action").GetString();
            string? picked=null;
            if(action is "online" or "local"){
                ExactProperties(payload,"action","name","alias","mime","temporary");
                if(action=="local"){
                    var css=payload.GetProperty("mime").GetString()=="text/css";
                    var dialog=new Microsoft.Win32.OpenFileDialog {
                        Title=_surfaceLanguage=="en"?"Select a library file":"选择依赖文件",
                        Filter=css?"CSS (*.css)|*.css":"JavaScript (*.js;*.mjs)|*.js;*.mjs",Multiselect=false,CheckFileExists=true
                    };
                    if(dialog.ShowDialog(this)!=true)return JsonSerializer.SerializeToElement(new {cancelled=true});
                    picked=dialog.FileName;
                }
            }
            else if(action=="list")ExactProperties(payload,"action");
            else ExactProperties(payload,"action","id");
            return await service.ManageAsync(payload,picked,token);
        }
        catch(InvalidDataException e) {return JsonSerializer.SerializeToElement(new {error=e.Message.StartsWith("LIBRARY_",StringComparison.Ordinal)?e.Message:"LIBRARY_INPUT"});}
        catch(Exception e)when(e is IOException or UnauthorizedAccessException or HttpRequestException or OperationCanceledException or ArgumentException or InvalidOperationException or KeyNotFoundException){
            return JsonSerializer.SerializeToElement(new {error=e is HttpRequestException or OperationCanceledException?"LIBRARY_NETWORK":"LIBRARY_IO"});
        }
    }
}
