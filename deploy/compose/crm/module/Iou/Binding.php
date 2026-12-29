<?php

namespace Espo\Modules\Iou;

use Espo\Core\Authentication\Oidc\Login;
use Espo\Core\Authentication\Oidc\UserProvider;
use Espo\Core\Binding\Binder;
use Espo\Core\Binding\BindingProcessor;
use Espo\Modules\Iou\Classes\Oidc\RoleRequiredUserProvider;

class Binding implements BindingProcessor
{
    public function process(Binder $binder): void
    {
        // Only the sign-in; the default provider still finds and creates users.
        $binder
            ->for(Login::class)
            ->bindImplementation(UserProvider::class, RoleRequiredUserProvider::class);
    }
}
