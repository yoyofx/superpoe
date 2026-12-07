// WASAPI process loopback for the Windows sound preview smoke test.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <mmdeviceapi.h>
#include <wrl.h>

#include <cstdio>
#include <cstdlib>
#include <cwchar>
#include <filesystem>
#include <fstream>
#include <vector>

using Microsoft::WRL::ComPtr;

class Activation final : public Microsoft::WRL::RuntimeClass<
    Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,
    IActivateAudioInterfaceCompletionHandler, Microsoft::WRL::FtmBase> {
public:
    HANDLE done = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    ComPtr<IAudioClient> client;
    HRESULT status = E_FAIL;

    ~Activation() { if (done) CloseHandle(done); }

    STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation* operation) override {
        ComPtr<IUnknown> result;
        HRESULT activation = E_FAIL;
        status = operation->GetActivateResult(&activation, result.GetAddressOf());
        if (SUCCEEDED(status)) status = activation;
        if (SUCCEEDED(status)) status = result.As(&client);
        SetEvent(done);
        return S_OK;
    }
};

void check(HRESULT status, const char* stage) {
    if (FAILED(status)) {
        std::fprintf(stderr, "%s failed: 0x%08lx\n", stage, static_cast<unsigned long>(status));
        std::exit(1);
    }
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 3) return 2;
    check(CoInitializeEx(nullptr, COINIT_MULTITHREADED), "CoInitializeEx");
    {
        AUDIOCLIENT_ACTIVATION_PARAMS config{};
        config.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
        config.ProcessLoopbackParams.TargetProcessId = std::wcstoul(argv[1], nullptr, 10);
        config.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
        PROPVARIANT params{};
        params.vt = VT_BLOB;
        params.blob.cbSize = sizeof(config);
        params.blob.pBlobData = reinterpret_cast<BYTE*>(&config);
        auto callback = Microsoft::WRL::Make<Activation>();
        if (!callback || !callback->done) return 1;
        ComPtr<IActivateAudioInterfaceAsyncOperation> operation;
        check(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient),
            &params, callback.Get(), operation.GetAddressOf()), "ActivateAudioInterfaceAsync");
        if (WaitForSingleObject(callback->done, 5000) != WAIT_OBJECT_0) {
            std::fputs("Process loopback activation timed out\n", stderr);
            return 1;
        }
        check(callback->status, "Process loopback activation");

        WAVEFORMATEX format{WAVE_FORMAT_PCM, 2, 44100, 176400, 4, 16, 0};
        auto& client = callback->client;
        check(client->Initialize(AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
            0, 0, &format, nullptr), "IAudioClient::Initialize");
        ComPtr<IAudioCaptureClient> capture;
        check(client->GetService(IID_PPV_ARGS(capture.GetAddressOf())), "GetService");
        std::ofstream output(std::filesystem::path(argv[2]), std::ios::binary);
        if (!output) return 1;
        check(client->Start(), "IAudioClient::Start");
        std::puts("ready");
        std::fflush(stdout);

        // The parent signals the end of the sample by writing to stdin.
        const HANDLE control = GetStdHandle(STD_INPUT_HANDLE);
        std::vector<char> silence;
        for (;;) {
            UINT32 available = 0;
            check(capture->GetNextPacketSize(&available), "GetNextPacketSize");
            while (available) {
                BYTE* data = nullptr;
                UINT32 frames = 0;
                DWORD flags = 0;
                check(capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr), "GetBuffer");
                const size_t bytes = frames * format.nBlockAlign;
                if (flags & AUDCLNT_BUFFERFLAGS_SILENT) {
                    silence.resize(bytes, 0);
                    output.write(silence.data(), bytes);
                } else {
                    output.write(reinterpret_cast<const char*>(data), bytes);
                }
                check(capture->ReleaseBuffer(frames), "ReleaseBuffer");
                check(capture->GetNextPacketSize(&available), "GetNextPacketSize");
            }
            DWORD waiting = 0;
            if (!PeekNamedPipe(control, nullptr, 0, nullptr, &waiting, nullptr) || waiting) break;
            Sleep(10);
        }
        check(client->Stop(), "IAudioClient::Stop");
        output.close();
        if (!output) return 1;
    }
    CoUninitialize();
    return 0;
}
