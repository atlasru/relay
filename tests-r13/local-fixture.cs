// Test double only: emulate the public llama.cpp loopback HTTP contract without inference.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;

static class Fixture {
    static int Main(string[] args) {
        var argv = new HashSet<string>(args);
        if (Get(args,"--host") != "127.0.0.1" || !argv.Contains("--offline") || !argv.Contains("--no-webui") || !argv.Contains("--no-slots")) return 8;
        if (Environment.GetEnvironmentVariable("RELAY_TEST_MUST_NOT_LEAK") != null) return 9;
        string alias = Get(args,"--alias"), file = Path.GetFileName(Get(args,"--model")), auth = Environment.GetEnvironmentVariable("LLAMA_API_KEY");
        if (auth == null || alias == null) return 10;
        if (file == "delayed.gguf") Thread.Sleep(1500);
        if (file == "exit.gguf") return 23;
        bool projector = Get(args,"--mmproj") != null;
        var server = new TcpListener(IPAddress.Loopback, Int32.Parse(Get(args,"--port")));
        server.Start();
        while(true) {
            var client = server.AcceptTcpClient();
            ThreadPool.QueueUserWorkItem(_ => Handle(client,alias,auth,file,projector));
        }
    }
    static string Get(string[] argv,string key) { int i = Array.IndexOf(argv,key); return i >= 0 && i < argv.Length-1 ? argv[i+1] : null; }
    static void Handle(TcpClient client,string alias,string auth,string file,bool projector) {
        try {
            using (client) using (var stream = client.GetStream()) {
                client.ReceiveTimeout = 4000;
                var header = new List<byte>();
                int current;
                while((current = stream.ReadByte()) != -1) {
                    header.Add((byte)current);
                    int n = header.Count;
                    if (n >= 4 && header[n-4]==13 && header[n-3]==10 && header[n-2]==13 && header[n-1]==10) break;
                    if (n >= 8192) return;
                }
                string head = Encoding.ASCII.GetString(header.ToArray());
                string[] lines = head.Split(new string[]{"\r\n"},StringSplitOptions.None);
                string request = lines[0];
                int length = 0;
                bool authorized = false;
                foreach(string line in lines) {
                    if (line.StartsWith("authorization:",StringComparison.OrdinalIgnoreCase)) authorized = line.Substring(14).Trim()=="Bearer "+auth;
                    if (line.StartsWith("content-length:",StringComparison.OrdinalIgnoreCase)) Int32.TryParse(line.Substring(15).Trim(),out length);
                }
                if (!authorized && file != "no-auth.gguf") { Reply(stream,"401 Unauthorized","application/json","{}"); return; }
                if (request.StartsWith("GET /v1/models ")) {
                    string modality = "";
                    if (file == "vision-arch.gguf" || file == "vision-negative.gguf" || file == "vision-decisions.gguf") {
                        string input = file == "vision-negative.gguf" ? "\"text\"" : "\"text\",\"image\"";
                        string output = file == "vision-decisions.gguf" ? "decisions" : "text";
                        modality = ",\"architecture\":{\"input_modalities\":[" + input + "],\"output_modalities\":[\"" + output + "\"]}";
                    }
                    Reply(stream,"200 OK","application/json","{\"data\":[{\"id\":\"" +
                        (file == "wrong.gguf" ? "wrong" : alias) + "\"" + modality + "}]}"); return;
                }
                if (request.StartsWith("GET /props ")) {
                    bool vision = projector && (file == "vision-legacy.gguf" || file == "vision-wrong-props.gguf" || file=="vision-negative.gguf");
                    Reply(stream,"200 OK","application/json","{\"model_alias\":\"" +
                        (file == "vision-wrong-props.gguf" ? "stale" : alias) +
                        "\",\"modalities\":{\"vision\":" + (vision ? "true" : "false") + "}}"); return;
                }
                if (!request.StartsWith("POST /v1/chat/completions ") || length < 1 || length > 200000) { Reply(stream,"400 Bad Request","application/json","{}"); return; }
                byte[] bytes = new byte[length];
                for(int offset=0;offset<length;) {
                    int read = stream.Read(bytes,offset,length-offset);
                    if (read <= 0) return;
                    offset += read;
                }
                string payload = Encoding.UTF8.GetString(bytes);
                string latest = payload.Substring(Math.Max(0,payload.LastIndexOf("\"role\":\"user\",\"content\":\"",StringComparison.Ordinal)));
                if (!payload.Contains("\"model\":\"" + alias + "\"") || payload.Contains("\"tools\":")) { Reply(stream,"400 Bad Request","application/json","{}"); return; }
                // Dedicated synthetic fixture for bounded persistent inference; no real inference or network.
                if (file == "persistent-fixture.gguf") {
                    var stageMatch = Regex.Match(latest, @"\[Relay inference stage: ([a-z-]+)\]");
                    var stage = stageMatch.Success ? stageMatch.Groups[1].Value : "standard";
                    var tokenMatch = Regex.Match(payload, @"""max_tokens"":(\d+)");
                    if (!tokenMatch.Success) { Reply(stream,"400 Bad Request","application/json","{}"); return; }
                    string content;
                    switch(stage) {
                        case "standard": content="ordinary"; break;
                        case "candidate-a": content="wrong"; break;
                        case "candidate-b": content="correct"; break;
                        case "review": content="use correct"; break;
                        case "final": content="final answer"; break;
                        default: Reply(stream,"400 Bad Request","application/json","{}"); return;
                    }
                    File.AppendAllText(Path.Combine(Directory.GetCurrentDirectory(),"requests.jsonl"),
                        "{\"stage\":\"" + stage + "\",\"max_tokens\":" + tokenMatch.Groups[1].Value + ",\"toolFields\":false}\n",
                        new UTF8Encoding(false));
                    Write(stream,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n");
                    Write(stream,"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"private fixture\",\"content\":\"" + content + "\"},\"finish_reason\":null}]}\n\n");
                    Write(stream,"data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n");
                    return;
                }
                if (payload.Contains("\"image_url\"")) {
                    var match = Regex.Match(payload,"\"url\":\"data:image/jpeg;base64,([A-Za-z0-9+/=]+)\"");
                    if (!projector || !match.Success || Regex.Matches(payload,"\"role\":\"user\"").Count != 1 ||
                        !payload.Contains("\"stream\":false") || payload.Contains("fixture-history") ||
                        payload.Contains(auth) || payload.Contains("screen-secret-path")) {
                        Reply(stream,"400 Bad Request","application/json","{}"); return;
                    }
                    byte[] frame = Convert.FromBase64String(match.Groups[1].Value);
                    string hash;
                    using (var sha = SHA256.Create()) hash = BitConverter.ToString(sha.ComputeHash(frame)).Replace("-","").ToLowerInvariant();
                    if (payload.Contains("fixture-hold")) Thread.Sleep(3000);
                    Reply(stream,"200 OK","application/json","{\"choices\":[{\"message\":{\"content\":\"exact:" + hash + "\"}}]}"); return;
                }
                if (latest.Contains("fixture-project-")) {
                    bool systemAtStart = payload.Contains("\"messages\":[{\"role\":\"system\"");
                    bool alpha = payload.Contains("localProjectAlpha") || payload.Contains("localNotesAlpha");
                    bool bravo = payload.Contains("localProjectBravo") || payload.Contains("localNotesBravo");
                    bool updated = payload.Contains("localProjectUpdated") || payload.Contains("localNotesUpdated");
                    bool cleanUser = !latest.Contains("localProject") && !latest.Contains("localNotes");
                    bool valid = cleanUser && (
                        latest.Contains("fixture-project-alpha") && systemAtStart && alpha && !bravo && !updated ||
                        latest.Contains("fixture-project-bravo") && systemAtStart && bravo && !alpha && !updated && !payload.Contains("fixture-project-alpha") ||
                        latest.Contains("fixture-project-updated") && systemAtStart && updated && !alpha && !bravo && payload.Contains("fixture-project-alpha") ||
                        latest.Contains("fixture-project-private") && !systemAtStart && !alpha && !bravo && !updated &&
                        !payload.Contains("fixture-project-alpha") && !payload.Contains("fixture-project-bravo"));
                    Reply(stream,"200 OK","application/json","{\"choices\":[{\"message\":{\"content\":\"" +
                        (valid ? "project-context-ok" : "project-context-mismatch") + "\"}}]}"); return;
                }
                if (latest.Contains("fixture-json")) {
                    Reply(stream,"200 OK","application/json","{\"choices\":[{\"message\":{\"content\":\"JSON reply\"}}]}"); return;
                }
                if (latest.Contains("fixture-redirect")) {
                    Write(stream,"HTTP/1.1 302 Found\r\nLocation: http://example.invalid/do-not-follow\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"); return;
                }
                Write(stream,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n");
                Write(stream,": heartbeat\r\n\r\ndata: {\"choices\":[{\"delta\":{\"reasoning_content\":\"private reasoning\"}}]}\r\n\r\n");
                if (latest.Contains("fixture-malformed")) { Write(stream,"data: {??}\n\n"); return; }
                if (latest.Contains("fixture-abort")) { Write(stream,"data: {\"choices\":[{\"delta\":{\"content\":\"Part\"}}]}\n\n"); Thread.Sleep(3000); }
                if (latest.Contains("fixture-truncated")) { Write(stream,"data: {\"choices\":[{\"delta\":{\"content\":\"Part\"}}]}\n\n"); return; }
                string text = latest.Contains("fixture-context") && payload.Contains("fixture-history") ? "context copied" : "привет!";
                byte[] answer = Encoding.UTF8.GetBytes("data: {\"choices\":[{\"delta\":{\"content\":\""+text+"\"}}]}\r\n\r\n");
                int split = Array.FindIndex(answer, b => b >= 128);
                if (split < 0) split = 8;
                stream.Write(answer,0,split+1); stream.Flush(); Thread.Sleep(25);
                stream.Write(answer,split+1,answer.Length-split-1);
                Write(stream,"data: {\"choices\":[{\"finish_reason\":\"stop\"}]}\n\n" + "data: [DONE]\n\n");
            }
        } catch { }
    }
    static void Reply(NetworkStream stream,string status,string type,string content) {
        byte[] bytes = Encoding.UTF8.GetBytes(content);
        Write(stream,"HTTP/1.1 "+status+"\r\nContent-Type: "+type+"\r\nContent-Length: "+bytes.Length+"\r\nConnection: close\r\n\r\n");
        stream.Write(bytes,0,bytes.Length);
    }
    static void Write(NetworkStream stream,string text) {
        byte[] bytes = Encoding.UTF8.GetBytes(text);
        stream.Write(bytes,0,bytes.Length);
        stream.Flush();
    }
}
