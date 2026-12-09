#include "llama.h"

#include <algorithm>
#include <iostream>
#include <iterator>
#include <memory>
#include <string>
#include <vector>

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    const std::string prompt((std::istreambuf_iterator<char>(std::cin)), {});
    if (prompt.empty() || prompt.size() > 8192) return 2;
    ggml_backend_load_all();

    std::unique_ptr<llama_model, decltype(&llama_model_free)> model(
        llama_model_load_from_file(argv[1], llama_model_default_params()), llama_model_free);
    if (!model) return 3;
    const auto *vocab = llama_model_get_vocab(model.get());
    std::vector<llama_token> tokens(4096);
    int count = llama_tokenize(vocab, prompt.data(), prompt.size(), tokens.data(), tokens.size(), false, true);
    if (count <= 0) return 4;

    auto params = llama_context_default_params();
    params.n_ctx = 4608;
    params.n_batch = 256;
    params.n_threads = 3;
    params.n_threads_batch = 3;
    std::unique_ptr<llama_context, decltype(&llama_free)> ctx(
        llama_init_from_model(model.get(), params), llama_free);
    if (!ctx) return 5;

    const char *grammar = R"(
root ::= "{" ws "\"title\"" ws ":" ws str ws "," ws "\"reflection\"" ws ":" ws str ws "," ws "\"action\"" ws ":" ws str ws "}"
ws ::= [ ]?
str ::= "\"" char+ "\""
char ::= [^"\\\x00-\x1f] | "\\" ["\\nrt]
)";
    std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(
        llama_sampler_chain_init(llama_sampler_chain_default_params()), llama_sampler_free);
    auto *constraint = llama_sampler_init_grammar(vocab, grammar, "root");
    if (!sampler || !constraint) return 6;
    llama_sampler_chain_add(sampler.get(), constraint);
    llama_sampler_chain_add(sampler.get(), llama_sampler_init_top_k(25));
    llama_sampler_chain_add(sampler.get(), llama_sampler_init_temp(0.5f));
    llama_sampler_chain_add(sampler.get(), llama_sampler_init_dist(42));

    for (int offset = 0; offset < count;) {
        const int length = std::min(count - offset, 256);
        if (llama_decode(ctx.get(), llama_batch_get_one(tokens.data() + offset, length)) != 0) return 7;
        offset += length;
    }
    std::string result;
    for (int i = 0; i < 250; ++i) {
        auto token = llama_sampler_sample(sampler.get(), ctx.get(), -1);
        if (llama_vocab_is_eog(vocab, token)) {
            std::cout << result;
            return 0;
        }
        char piece[512];
        auto size = llama_token_to_piece(vocab, token, piece, sizeof(piece), 0, false);
        if (size < 0 || result.size() + size > 3500) return 8;
        result.append(piece, size);
        if (llama_decode(ctx.get(), llama_batch_get_one(&token, 1)) != 0) return 7;
    }
    return 9;
}
